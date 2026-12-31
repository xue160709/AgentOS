import '@xue160709/omni-ui-react/styles.css'
import '../src/style.css'
import { MultimodalProvider } from '@xue160709/omni-ui-react'
import { agentOsMultimodalConfig } from '../src/multimodal/config'
import { createRoot } from 'react-dom/client'
import { I18nProvider, LOCALE_STORAGE_KEY } from '../src/i18n/i18n'
import { Transcript } from '../src/components/chat/Transcript'
import { foldChatRunEvent } from '../src/project-chat-reducer'
import { GroupComposer } from '../src/components/collaboration/GroupComposer'
import { ChatPage } from '../src/components/chat/ChatPage'
import { threadChatStore } from '../src/components/chat/thread-chat-state-store'
import { BrokerSnapshotStore } from '../src/components/chat/broker-snapshot-source'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT } from '../src/app-events'
import { CliBackendSettingsPanel } from '../src/components/setting/CliBackendSettingsPanel'

localStorage.setItem(LOCALE_STORAGE_KEY,'zh')
const root = createRoot(document.querySelector('#app'))
const wait = (ms=50) => new Promise(resolve => setTimeout(resolve,ms))
const find = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const check = (ok, message) => { if (!ok) throw Error(message + ' · ' + document.body.innerText.slice(-240)) }
const click = async el => { check(el && !el.disabled, 'unavailable control'); el.click(); await wait() }
const change = async (el, value) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value)
  el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))
  await wait()
}
const until = async (predicate, reason) => {
  for(let step=0; step<50; step++) { if(predicate())return; await wait() }
  check(false,reason)
}
const key = async (el, value, detail={}) => {
  el.dispatchEvent(new KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true,...detail}))
  await wait()
}
const ok = value => ({ok:true,value})
const noop = () => {}
const project={id:'p',name:'Workspace',path:'/tmp'}
const activeThread={id:'t',title:'Existing',projectId:'p',creationSource:{kind:'user'}}
const modelPick = {backendId:'codex',providerId:'codex',anthropicModel:'same'}
const passed=[]
async function chat(kind) {
  const store=new BrokerSnapshotStore()
  const initial={routeGeneration:1,runs:[],pendingPrompts:[],permissionMode:'default'}
  store.set('p',initial)
  const submitted=[], picks=[], cancelled=[], permissions=[]
  const responses=[]
  let submitFault
  let enabled = true, dshEnabled = false, handshakeOk = false, includeImage = false, failPick = false
  const cli = (enabled,models)=>({enabled,models,defaultModel:models[0],executablePath:''})
  const shot = name => kind === 'main' && window.takeShot?.(name)
  const attach = async () => { await click(find('.composer-add')); await click(find('.composer-attach')) }
  const opened=[]
  let globalReads=0, nativeReads=0, releaseRead, newChats=0
  const chatRef = {current:null}
  const groupRef = {kind:'group',id:'research'}
  const docRef = {kind:'document',id:'manual'}
  const sources = [{...groupRef,name:'研究方法',detail:'1 份资料'},{...docRef,name:'实验设计报告.pdf',detail:'研究方法'}]
  let referencesAvailable = true, libraryReads = 0
  const message=(id,content,role='user')=>({id,type:'message',role,content,status:'done'})
  const other={id:'q',name:'产品设计',path:'/other'}
  const related=[
    {id:'empty',projectId:'p',title:'只有工具调用',updatedAt:100},
    {id:'here',projectId:'p',title:'输入框方案',updatedAt:30},
    {id:'there',projectId:'q',title:'权限设计讨论',updatedAt:50},
    {id:'archived',projectId:'q',title:'归档的对话',updatedAt:90,archivedAt:100},
  ]
  const items=[message('ask','列出需要确认的操作。'),message('answer','跨项目引用需要手动选择。','assistant'),
    {id:'raw',type:'tool',name:'Read',inputPreview:'private tool body',toolUseId:'tool',status:'done'}, {...message('partial','unfinished'),status:'streaming'}]
  for(const row of related)threadChatStore.set(row.id,{model:'codex',modelPick,items:row.id==='empty'?items.slice(2):items})
  window.desktop={
    getThreadTokens:async()=>({agents:{'plain-answer':[
      {id:'child:recovered:a',type:'subagent',requestId:'recovered',agentKey:'a',title:'历史子任务',status:'done',steps:[]},
    ]}}),
    library:{mentions:async (projectId,query,refs)=>{
      libraryReads++
      check(kind==='main' && projectId==='p','scoped window queried the library')
      if(!referencesAvailable) return []
      return sources.filter(item=>refs ? refs.some(ref=>ref.id===item.id&&ref.kind===item.kind) : item.name.includes(query))
    }},
    searchChatHistory:async (id,query)=>{
      globalReads++
      check(!id,'global search incorrectly scoped')
      return {ok:true,items:query==='手动选择'?[{documentKind:'message',role:'assistant',threadId:'there',itemId:'answer'}]:query==='unfinished'?[{documentKind:'message',role:'user',threadId:'there',itemId:'partial'}]:[]}
    },
    listRecentChats:async ({search})=>{
      globalReads++
      return {rows:search?[]:[
        {key:'linked',threadId:'here',title:'linked duplicate',tool:'codex',updatedAt:90,project:'Workspace'},
        {key:'native',title:'终端中讨论的任务',tool:'antigravity',updatedAt:40,project:'Desktop'},
      ]}
    },
    readRecentChat:async id=>{nativeReads++;check(id==='native','unexpected CLI body read');return {items:[message('native','native excerpt')],incomplete:true}},
  }
  const commands = ['goal','/goal','btw','native-cmd','/already','native-cmd','bad path']
  const bridge = {
    getThreadStatus:async ({threadId})=>{
      check(kind!=='main' && threadId==='t','status scope')
      const backend=threadChatStore.read(threadId).modelPick?.backendId
      return ok({threadId,slashCommands:backend==='codex'?commands:['other-command']})
    },
    kind: kind === 'runtime' ? 'runtime' : 'project',
    getModelCatalog:async()=>ok({backendCapabilities:{codex:{autoReview:'native-account'},antigravity:{autoReview:'native'},'deepseek-harness':{}},providers:[],activeProviderId:'',activeAnthropicModel:'',cliBackends:{backends:{
      codex:{...cli(enabled,['same','only-codex']),reasoningEfforts:{same:['low','high']}},antigravity:cli(true,['same','only-agy']),
      'deepseek-harness':cli(dshEnabled,['flash']),
    }}}),
    getAgentContext:async()=>ok({skills:[{kind:'skill',title:'/fixture',relativePath:'fixture.md',scope:'project',source:'agents',description:'自定义技能'}],
      agents:[{kind:'agent',name:'writer',description:'文案',relativePath:'writer.md',scope:'project',source:'agents'}]}),
    searchFiles:async ({query})=>ok('src/Input.tsx'.toLowerCase().includes(query.toLowerCase()) ? [{relativePath:'src/Input.tsx',type:'file',label:'Input.tsx'}]:[]),
    readReferences:async ({relativePaths})=>{
      check(relativePaths[0]==='src/Input.tsx','file path escaped scope')
      if(releaseRead===true)await new Promise(resolve=>{releaseRead=resolve})
      return ok({attachments:[{id:'src',name:'Input.tsx.txt',mimeType:'text/plain',kind:'text',size:8,text:'const input = 1'}],skipped:[]})
    },
    setThreadModel:async({modelPick})=>{
      if(failPick) return {ok:false,error:{code:'invalid-argument',message:'selection rejected'}}
      picks.push(modelPick)
      threadChatStore.set('t',prev=>({...prev,modelPick}))
      return ok()
    },
    answerPrompt:async input=>{responses.push(input);store.set('p',initial);return ok()},
    submitRun:async input=>{
      if (submitFault==='bridge') throw new Error('IPC off /private/path')
      if (submitFault) return {ok:false,error:{code:submitFault,message:'backend busy /private/path'}}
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
  const props={activeProject:project,activeThread,threads:[activeThread,...related],projects:[project,other],projectOrderIds:['p','q'],onNewThread:()=>{newChats++},
    onOpenAside:kind==='main'?text=>opened.push(text):undefined,
    agentStatusSnapshot:kind==='main'?{threadId:'t',backendId:'codex',slashCommands:commands}:null,

    threadRunStates:{},chatBridge:bridge,projectChatSnapshots:store,projectChatEnabled:true,agentMode:{enabled:false},
    onStatusChange:noop,onRefreshAgentStatus:noop,hiddenSkillPaths:[],onThreadChatStateChange:noop,
    projectWindow:kind!=='main'}
  threadChatStore.set('t',{model:'same',modelPick,items:[{id:'msg',type:'message',role:'user',status:'done',content:'old-history'}]})
  let generation=0
  const render=()=>root.render(<I18nProvider>
    <MultimodalProvider config={agentOsMultimodalConfig} resolverMode="rule-first" language="zh-CN" device="desktop">
      <ChatPage ref={chatRef} key={kind+generation} {...props}/>
    </MultimodalProvider>
  </I18nProvider>)
  render(); await wait();await wait()
  const model=find('#composer-model-trigger'), permission=find('.composer-mode-button'), send=find('#btn-send'), text=find('#chat-form textarea')
  const switchTool=async value=>{
    if(!find('.composer-backend select'))await click(model)
    await change(find('.composer-backend select'),value)
  }
  check(!find('.composer-footer select') && model.dataset.backend==='codex' && model.textContent.includes('same') && permission,kind+' missing grouped controls')
  await shot('footer')
  check(permission.disabled===(kind==='runtime'),'wrong permission scope')
  if (kind!=='runtime') {
    await click(permission)
    check(all('.composer-mode-option').map(el=>el.dataset.mode).join(',')==='auto,default,plan','basic permissions')
    await shot('permissions')
    await click(find('.composer-advanced'))
    check(all('.composer-mode-option').length===5,'advanced permissions')
    await click(find('[data-mode="auto"]'))
    check(!picks.length && permissions[0]==='auto','permission changed model')
  }
  await click(model)
  check(find('.composer-backend select').value==='codex' && find('[data-testid=composer-effort]'),'active tool / effort missing')
  await shot('model')
  await click(model)
  const choice = (pattern,scope='.composer-autocomplete-option')=>all(scope).find(el=>pattern.test(el.textContent))
  const dialogue='.composer-reference-dialog'
  const selectSuggestion=async pattern=>{
    await until(()=>choice(pattern),'missing suggestion '+pattern)
    await click(choice(pattern))
  }
  const sourceChip='[data-testid=library-reference]'
  if (kind==='main') {
    await change(text,'检查方法@')
    await selectSuggestion(/引用资料库/)
    await until(()=>choice(/研究方法/) && choice(/实验设计报告/),'library catalog missing')
    await shot('library-suggestions')
    await selectSuggestion(/研究方法.*资料库分组/)
    check(text.value==='检查方法' && !submitted.length && find(sourceChip),'group selection changed or sent the draft')
    check(await chatRef.current.insertLibraryReference(docRef,'p'),'could not insert from library')
    await wait()
    check(!await chatRef.current.insertLibraryReference(docRef,'another-project'),'wrong project accepted')
    check(all(sourceChip).length===2 && find('[data-testid=library-reference-notice]') && !submitted.length,'missing source chips or disclosure')
    await shot('library-selected')
    await click(find(sourceChip+' .composer-attachment__remove'))
    check(all(sourceChip).length===1 && find(sourceChip).innerText.includes('实验设计报告'),'removed wrong source')
    await change(text,'检查方法@资料库：研究')
    await selectSuggestion(/研究方法.*资料库分组/)
    referencesAvailable=false
    await click(send)
    check(!submitted.length && all(sourceChip).length===2 && text.value==='检查方法','removed source was sent or erased the draft')
    referencesAvailable=true
    await click(send)
    const run = submitted.pop()
    check(run?.text==='检查方法' && !run.attachments.length && JSON.stringify(run.libraryRefs)===JSON.stringify([docRef,groupRef])
      && !JSON.stringify(run).includes('实验设计报告') && !find(sourceChip),'library metadata leaked or draft survived a successful send')
    const old = threadChatStore.read('t')
    let edited = 0
    bridge.editAndSubmitRun = async () => { edited++; return ok({requestId:'edit'}) }
    threadChatStore.set('t',{ ...old, items:[
      {...message('library-question','原始问题'),hadLibraryReferences:true},
      {...message('library-failure','offline','assistant'),status:'error'},
    ]})
    await until(()=>find('.chat-recovery [data-recovery=restore]'),'missing library recovery')
    await click(find('.chat-recovery [data-recovery=restore]'))
    check(text.value==='原始问题' && document.body.innerText.includes('原消息引用过资料'),'missing library reselection notice')
    await change(text,'保留我的草稿')
    await click(find('[data-transcript-item-id=library-question] [aria-label="编辑消息"]'))
    await change(find('.chat-message-edit textarea'),'修改过的问题')
    await click(find('.chat-message-edit__btn--submit'))
    check(!edited && !submitted.length && text.value==='保留我的草稿\n\n修改过的问题' && document.body.innerText.includes('原消息引用过资料'),
      'editing a prior library turn replayed it or overwrote the current draft')
    threadChatStore.set('t',{ ...old, items:[message('plain-question','修改前的问题'),message('plain-answer','原有回答','assistant')] })
    await until(()=>find('[data-transcript-item-id=plain-question] [aria-label="编辑消息"]'),'missing original')
    await until(()=>find('[data-testid=transcript-agents]'),'missing recovered subagent in rendered answer')
    await click(find('[data-transcript-item-id=plain-question] [aria-label="编辑消息"]'))
    check(find('.chat-message-edit')?.innerText.includes('后面的记录会移除'),'editing lacks a history warning')
    await change(find('.chat-message-edit textarea'),'新的问题，请保留')
    let finishEdit
    bridge.editAndSubmitRun = ({editOrigin}) => new Promise(resolve=>{
      check(editOrigin?.originalText==='修改前的问题' && editOrigin.itemCount===2 && editOrigin.tailId==='plain-answer','recovered agent must not change the edit origin')
      edited++;finishEdit=resolve
    })
    find('.chat-message-edit__btn--submit').click()
    find('.chat-message-edit__btn--submit')?.click()
    await wait()
    check(edited===1 && find('.chat-message-edit__btn--submit')?.disabled,'duplicate edit or editor dismissed before acknowledgement')
    finishEdit({ok:false,error:{code:'thread-busy',message:'Thread is busy.'}})
    await wait()
    check(find('.chat-message-edit textarea')?.value==='新的问题，请保留' && text.value==='保留我的草稿\n\n修改过的问题' &&
      find('.chat-message-edit [role=alert]')?.innerText.includes('等待') && !find('.composer-notices')?.innerText.includes('等待'),
      'rejected edit discarded text or warned on the wrong draft')
    const editButtons = all('.chat-message-edit__actions button')
    check(editButtons.length === 2 && editButtons[0].offsetTop === editButtons[1].offsetTop,'edit buttons wrapped')
    await shot('edit-retained')
    bridge.editAndSubmitRun = async () => { edited++; return ok({requestId:'edit'}) }
    await click(find('.chat-message-edit__btn--submit'))
    check(edited===2 && !find('.chat-message-edit'),'successful retry did not close editor')
    await click(find('[data-transcript-item-id=plain-question] [aria-label="编辑消息"]'))
    await change(find('.chat-message-edit textarea'),'窗口里未发出的修改')
    threadChatStore.set('t',prev=>({...prev,items:[...prev.items,message('another','另一个窗口的新回答','assistant')]}))
    await until(()=>find('[data-transcript-item-id=another]'),'missing concurrent answer')
    await click(find('.chat-message-edit__btn--submit'))
    check(edited===2 && find('.chat-message-edit textarea')?.value==='窗口里未发出的修改' &&
      find('.chat-message-edit [role=alert]')?.innerText.includes('记录已变更'),'an edit erased a concurrent reply')
    check(find('.chat-message-edit__btn--submit')?.innerText.includes('转到草稿'),'no way to keep a concurrent edit')
    await shot('concurrent-edit')
    await click(find('.chat-message-edit__btn--submit'))
    check(edited===2 && !submitted.length && !find('.chat-message-edit') && find('[data-transcript-item-id=another]') &&
      text.value==='保留我的草稿\n\n修改过的问题\n\n窗口里未发出的修改','lost concurrent edits when transferring to draft')
    threadChatStore.set('t',{...old,items:[{...message('file-question','检查附件'),attachments:[
      {id:'file',name:'note.txt',size:4,kind:'text',mimeType:'text/plain',path:''},
    ]},message('file-answer','原来的回答','assistant')]})
    await until(()=>find('[data-transcript-item-id=file-question] [aria-label="编辑消息"]'),'missing file question')
    await click(find('[data-transcript-item-id=file-question] [aria-label="编辑消息"]'))
    check(find('.chat-message-edit__btn--submit')?.innerText.includes('转到草稿'),'file edit claims instant send')
    await change(find('.chat-message-edit textarea'),'核对附件标题')
    await click(find('.chat-message-edit__btn--submit'))
    check(edited===2 && !submitted.length && text.value.endsWith('窗口里未发出的修改\n\n核对附件标题') &&
      find('.composer-notices')?.innerText.includes('重新选择需要的附件') && document.body.innerText.includes('原来的回答'),
      'file edit silently submitted text without an attachment or lost the original answer')
    await shot('file-edit')
    threadChatStore.set('t',old)
    passed.push('PASS main · '+innerWidth+'px · @ library, from-library insertion, stale source, one-turn IDs, explicit send')
  } else {
    await change(text,'@')
    check(!choice(/引用资料库/) && !find('[data-prefix="@library:"]'),'scoped window lists library')
    check(!await chatRef.current.insertLibraryReference(docRef,'p') && !libraryReads,'scoped window opened library')
  }
  await change(text,'/')
  const pinned = () => (kind==='main'?['/goal','/btw']:['/goal']).every((name,i)=>all('.composer-autocomplete-option')[i]?.textContent.includes(name))
  check(pinned() && Boolean(choice(/\/btw/))===(kind==='main'),'common commands missing')
  await shot('commands')
  await selectSuggestion(/\/goal/)
  check(text.value==='/goal ' && send.disabled && !submitted.length,'empty goal submitted')
  await change(text,'/goal')
  check(all('.composer-autocomplete-option').length===1,'duplicate goal')
  await key(text,'Enter')
  check(text.value==='/goal ' && !submitted.length,'goal Enter did not prepare draft')
  await change(text,'/')
  check(all('.composer-autocomplete-option').length<=7 && choice(/我的技能/) && !choice(/fixture/),'unbounded first page')
  await selectSuggestion(/我的技能/)
  check(text.value==='/skill:' && choice(/fixture/),'skills category empty')
  await change(text,'/')
  await selectSuggestion(/更多操作/)
  await until(()=>choice(/native-cmd/),'missing scoped commands')
  check(choice(/native-cmd/) && !choice(/bad path/) && Boolean(choice(/btw/))===(kind==='main'),'wrong session commands')
  if(kind==='main'){
    await change(text,'/btw 旁聊素材');await click(send)
    check(!submitted.length && opened[0]==='旁聊素材' && !text.value,'aside sent to main')
  }
  await change(text,'/skill:no-such-skill')
  await key(text,'Enter')
  check(send.disabled && !submitted.length && text.value==='/skill:no-such-skill','lookup sent as a command')
  await key(text,'Escape')
  check(!send.disabled && !find('.composer-autocomplete-popover'),'Esc did not restore literal input')
  await change(text,'/审查');await key(text,'Tab')
  check(text.value==='/review ','review not discoverable')
  await change(text,'/')
  await key(text,'Enter',{isComposing:true})
  check(text.value==='/' && submitted.length===0,'IME Enter changed draft')
  await change(text,'/模型')
  await key(text,'Enter')
  check(text.value==='' && find('.composer-backend select') && !submitted.length,'model command not local')
  await key(window,'Escape')
  await change(text,'/permissions');await click(send)
  check(!submitted.length && !text.value && (kind==='runtime'?find('.composer-notices'):find('.composer-mode-popover')),'permissions command scope')
  await key(window,'Escape')
  await change(text,'/new');await key(text,'Enter')
  check(newChats===1 && !submitted.length && !text.value,'new command not local')
  await change(text,'/')
  check(pinned() && choice(/最近/) && choice(/\/new/),'recents missing')
  await change(text,'/fix');await key(text,'Tab')
  check(text.value==='/fixture ','skill completion regressed')
  await change(text,'@agent:w');await key(text,'Enter')
  check(text.value==='@agent-writer ','agent completion regressed')
  await change(text,'docs@example.com');check(!find('.composer-autocomplete-popover'),'email interpreted as mention')
  await change(text,'参考@')
  await until(()=>choice(/输入框方案/),'missing project thread')
  if(kind==='main')await until(()=>choice(/终端中/),'missing native thread')
  check(!choice(/归档|只有工具调用|linked duplicate|Existing/) && !nativeReads && (kind==='main')===Boolean(choice(/权限设计/)),'history scope or eager read')
  check(send.disabled,'unresolved mention can be submitted')
  await shot('mentions')
  await selectSuggestion(/输入框方案/)
  check(find(dialogue+'[open]') && all(dialogue+' option').length===3 && !find(dialogue).innerText.includes('private tool body'),'unsafe preview')
  await click(find(dialogue+' .btn-ghost'))
  check(text.value==='参考@' && !find('.composer-attachment'),'cancel lost draft')
  if(kind==='main'){
    await change(text,'@chat:')
    await selectSuggestion(/终端中/)
    check(nativeReads===1 && find(dialogue+' pre').innerText.includes('native excerpt') && find(dialogue+' small'),'native preview')
    await click(find(dialogue+' .btn-primary'))
    await click(find('.composer-attachment__remove'))
    await change(text,'@chat:unfinished')
    await wait(180)
    check(!choice(/权限设计讨论/),'unfinished result unexpectedly references the full conversation')
    await change(text,'参考@手动选择')
    await selectSuggestion(/权限设计讨论/)
  }else{
    await change(text,'参考@chat:手动选择')
    await selectSuggestion(/输入框方案/)
    check(!globalReads && !nativeReads,'global history accessed in scoped window')
  }
  check(find(dialogue+' select').value==='answer' && !find(dialogue+' pre').innerText.includes('列出需要'),'match must select only one message')
  await shot('quote')
  await change(find(dialogue+' select'),'')
  check(find(dialogue+' pre').innerText.includes('列出需要'),'range switch ignored')
  await change(find(dialogue+' select'),'answer')
  const previewText=find(dialogue+' pre').innerText
  await click(find(dialogue+' .btn-primary'))
  check(text.value==='参考' && all('.composer-attachment').length===1,'quote draft')
  await click(find('button.composer-attachment__copy'))
  check(find(dialogue+' pre').innerText===previewText,'preview != payload')
  await click(find(dialogue+' .btn-ghost'))
  await click(find('.composer-add'))
  check(find('.composer-add-menu:popover-open'),'add menu not open')
  await click(find('.composer-add'))
  check(!find('.composer-add-menu:popover-open'),'second click did not close add menu')
  await click(find('.composer-add'))
  await shot('add')
  await click(find('.composer-add-menu [data-prefix="@file:"]'))
  await selectSuggestion(/src\/Input.tsx/)
  check(all('.composer-attachment').length===2 && !text.value.includes('@file:'),'file was not attached')
  for (const copy of all('button.composer-attachment__copy')) {
    const left=copy.nextElementSibling.getBoundingClientRect().left
    check([...copy.children].every(el=>el.getBoundingClientRect().right<=left),'attachment overlaps remove')
  }
  await shot('attached')
  await click(send)
  const referenceRun=submitted.pop()
  check(referenceRun.threadId==='t' && referenceRun.text.trim()==='参考' && !referenceRun.libraryRefs &&
    referenceRun.attachments[0].text===previewText && referenceRun.attachments[1].text.includes('const input') &&
    !JSON.stringify(referenceRun).includes('列出需要') && !referenceRun.text.includes('@'),'reference payload changed')
  await change(text,'@Input')
  releaseRead=true
  await selectSuggestion(/src\/Input.tsx/)
  check(send.disabled && typeof releaseRead==='function','pending reference was sendable')
  props.activeThread=related[0];render();await wait()
  releaseRead();await wait()
  check(!find('.composer-attachment'),'late read leaked to another thread')
  props.activeThread=activeThread;render();await wait()
  await change(text,'draft')
  text.focus(); text.setSelectionRange(2,4); text.click(); await wait()
  await attach()
  check(all('.composer-attachment').length===2,'attachment collision')
  await switchTool('antigravity')
  check(send.disabled && find('.composer-backend select').value==='antigravity' && !find('[data-testid=composer-effort]'),'incomplete selection')
  find('#chat-form').requestSubmit(); await wait()
  check(!picks.length && !submitted.length,'premature binding or submit')
  check(all('.composer-model-option').length===2 && !document.body.innerText.includes('only-codex'),'mixed catalog')
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await wait()
  check(document.activeElement===text && text.selectionStart===2 && text.selectionEnd===4,'caret not restored')
  check(!find('.composer-model-popover') && !send.disabled && model.dataset.backend==='codex' && !picks.length,'cancel did not restore')
  enabled=false; window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT)); await wait()
  check(send.disabled && model.dataset.backend==='codex' && model.textContent.includes('same'),'silent fallback')
  enabled=true; window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT)); await wait()
  check(!send.disabled,'failed to restore')
  await switchTool('deepseek-harness')
  check(send.disabled && !model.disabled && all('.composer-notices button').length===2 && find('.composer-model-empty'),'missing setup action')
  await switchTool('antigravity');await click(find('.composer-model-option'))
  check(picks.length===1 && picks[0].backendId==='antigravity' && text.value==='draft' && !send.disabled,'selection not applied')
  await change(text,'/native-cmd')
  check(!choice(/native-cmd/),'stale CLI commands after model change')
  if(kind!=='main'){
    await change(text,'/other-command')
    await until(()=>choice(/other-command/),'new CLI scoped commands missing')
  }
  await change(text,'/compact');check(send.disabled,'compact must not consume draft attachments')
  await change(text,'draft');await click(send)
  check(submitted.length===1 && submitted[0].attachments.length===2 && !submitted[0].handoffContext && text.value==='' && !find('.composer-attachment'),'payload or clearing')
  await change(text,'/goal 验证测试通过');await click(send)
  check(submitted.length===2 && submitted[1].text==='/goal 验证测试通过','goal lost on submit')
  submitted.pop()
  await change(text,'/compact')
  check(!send.disabled && document.body.innerText.includes('/compact'),'missing compact command on agy')
  await click(send)
  check(submitted.length===2 && submitted[1].text==='/compact' && submitted[1].modelPick.backendId==='antigravity','compact not submitted')
  submitted.pop()
  store.set('p',{...initial,runs:[{threadId:'t',requestId:'r',phase:'waiting_permission'}],pendingPrompts:[
    {threadId:'t',requestId:'r',promptId:'pm',isOwnedByCaller:true,payload:{kind:'permission',permissionRequestId:'pm',toolUseId:'u',toolName:'Test'}}]})
  await wait()
  check(!find('.composer-model-popover') && model.disabled && permission.disabled,'unlocked during approval')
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
  await switchTool('deepseek-harness');await click(find('.composer-model-option'))
  if(kind!=='runtime') check(permission.textContent.includes('询问'),'auto fallback hidden')
  await change(text,'retry draft'); await attach()
  await click(send)
  check(submitted.length===1 && text.value==='retry draft' && all('.composer-attachment').length===2 &&
    find('.composer-notices')?.innerText.includes('检查安装和连接') && !find('.composer-notices')?.innerText.includes('SDK') &&
    find('.composer-notices button'),'startup failure lost input or recovery')
  await shot('setup-guidance')
  handshakeOk=true
  submitFault='thread-busy'
  await click(send)
  await shot('busy-draft')
  check(submitted.length===1 && text.value==='retry draft' && all('.composer-attachment').length===2 &&
    find('.composer-notices')?.innerText.includes('等待') && !find('.composer-notices button'),'busy turn lost the draft or suggested unrelated setup')
  submitFault='bridge'
  await click(send)
  await shot('uncertain-draft')
  check(submitted.length===1 && text.value==='retry draft' && all('.composer-attachment').length===2 &&
    find('.composer-notices')?.innerText.includes('对话记录') && !find('.composer-notices')?.innerText.includes('未发送') &&
    !document.body.innerText.includes('/private/path') && !find('.composer-notices button'),'lost acknowledgement treated as safe to resend')
  submitFault=undefined
  await click(send)
  check(submitted.length===2 && submitted[1].modelPick.backendId==='deepseek-harness' &&
    submitted[1].attachments.length===2 && text.value==='','unexpected retry')
  includeImage=true
  await change(text,'attachment draft'); await attach()
  await switchTool('codex')
  failPick=true
  await click(find('.composer-model-option'))
  check(send.disabled && text.value==='attachment draft' && all('.composer-attachment').length===3 &&
    find('.composer-notices')?.innerText.includes('selection rejected'),'failed selection discarded input')
  failPick=false
  await click(find('.composer-notices button'))
  check(model.dataset.backend==='deepseek-harness','failed selection changed binding')
  await switchTool('codex');await click(find('.composer-model-option'))
  check(send.disabled && find('.composer-notices')?.innerText.includes('check.png'),'unsupported image not identified')
  await click(find('.composer-attachment--image .composer-attachment__remove'))
  check(!send.disabled && text.value==='attachment draft','removal lost text')
  await click(send)
  check(submitted.length===3 && submitted[2].attachments.length===2 && submitted[2].text==='attachment draft','correction failed')
  check(find('.composer-footer').scrollWidth<=find('.composer-footer').clientWidth+1,'composer overflow')
  threadChatStore.set('t',{model:'legacy-model',items:[{id:'old',type:'message',role:'user',status:'done',content:'legacy'}]})
  await wait()
  await change(text,'legacy-draft')
  check(model.dataset.backend==='claude-code' && model.textContent.includes('legacy-model') && send.disabled,
    'legacy Claude implicitly switched to current CLI default')
  await switchTool('codex');await click(find('.composer-model-option'))
  check(!send.disabled && text.value==='legacy-draft','explicit selection did not recover legacy thread')
  threadChatStore.set('t',{model:'Claude Agent',items:[]})
  await wait()
  check(model.dataset.backend==='codex' && !send.disabled,'unbound new thread lost CLI default')
  threadChatStore.set('t',{model:'same',modelPick,items:[
    {id:'q',type:'message',role:'user',status:'done',content:'recover me'},
    {id:'a',type:'message',role:'assistant',status:'error',content:'partial'},
  ]})
  await wait()
  const retryInput=find('#chat-form textarea')
  const recover = action => find(`#chat-transcript .chat-recovery [data-recovery="${action}"]`)
  let copied
  Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText: async value => { copied=value } } })
  check(recover('restore') && retryInput.value==='legacy-draft','recovery disappeared behind a draft')
  await click(recover('copy'))
  check(copied==='recover me' && retryInput.value==='legacy-draft','copy touched draft or copied the failure')
  await click(recover('restore'))
  await shot('recover-failed')
  await click(recover('cancel'))
  check(retryInput.value==='legacy-draft' && submitted.length===3,'cancelling recovery changed a draft')
  await click(recover('restore'))
  await click(recover('append'))
  check(retryInput.value==='legacy-draft\n\nrecover me' && submitted.length===3,'append lost text or resent')
  await click(recover('restore'))
  await click(recover('replace'))
  check(retryInput.value==='legacy-draft\n\nrecover me','replace skipped confirmation')
  await key(recover('cancel'),'Escape')
  check(retryInput.value==='legacy-draft\n\nrecover me' && recover('restore'),'Escape changed draft')
  await click(recover('restore'))
  await click(recover('replace'))
  await click(recover('confirm'))
  check(retryInput.value==='recover me' && submitted.length===3,'confirmed replace did not restore original')
  await change(retryInput,'')
  await click(recover('restore'))
  check(retryInput.value==='recover me' && document.activeElement===retryInput && submitted.length===3 && !recover('restore'),
    'retry should restore only the original text, without resending')
  check(!document.body.innerText.includes('原消息引用过资料'),'ordinary recovery incorrectly claimed prior library use')
  await click(find('#btn-send'))
  await until(()=>submitted.length>3,'manual retry did not submit')
  check(submitted.length===4 && submitted[3].text==='recover me' && !retryInput.value,
    'manual retry must submit exactly once and clear only the accepted draft')
  includeImage=false
  threadChatStore.set('t',{model:'same',modelPick,items:[
    {...message('file-question','retry this file'),attachments:[{id:'old-ref',kind:'text',name:'previous.txt',size:8,path:'',mimeType:'text/plain'}]},
    {...message('file-error','offline','assistant'),status:'error'},
  ]})
  await wait()
  check(recover('files') && !find('.composer-attachment'),'lost reselect action or silently reattached a file')
  await click(recover('files'))
  await change(retryInput,'new draft')
  await click(recover('restore'))
  await click(recover('replace'))
  await change(retryInput,'edited during confirmation')
  check(!recover('confirm') && all('.composer-attachment').length===2,'stale confirmation could overwrite edits')
  await click(recover('restore'))
  await click(recover('append'))
  check(all('.composer-attachment').length===2 && retryInput.value==='edited during confirmation\n\nretry this file',
    'append removed current files')
  await click(recover('restore'))
  await click(recover('replace'))
  await click(recover('confirm'))
  check(!find('.composer-attachment') && retryInput.value==='retry this file' && submitted.length===4,
    'replace kept unrelated files or sent automatically')
  // A slow or failed draft read must not be bypassed via controls next to
  // the failed turn. Copy stays available without writing to the draft.
  let releaseDraft, writes=0, reads=0
  bridge.bindDrafts = () => async request => {
    if(request.op!=='read'){writes++;return ok(null)}
    if(++reads===1) return new Promise(resolve=>{releaseDraft=resolve})
    return ok({version:'saved-v1',text:'not yet loaded',references:[]})
  }
  generation++
  render()
  await until(()=>releaseDraft && recover('restore'),'delayed read never started')
  check(recover('restore').disabled && recover('files').disabled,'restored over loading draft')
  await click(recover('copy'))
  check(copied==='retry this file' && !writes,'copy during hydration edited draft')
  releaseDraft({ok:false,error:{code:'internal-error',message:'read failed'}})
  const retrySelector='.composer-notices button[data-mm-label="重试读取"]'
  await until(()=>find(retrySelector),'missing draft retry')
  check(recover('restore').disabled && recover('files').disabled && !writes,'restored over unread draft')
  await click(find(retrySelector))
  await until(()=>!recover('restore')?.disabled && find('#chat-input').value==='not yet loaded','retry did not unlock')
  check(reads===2 && !writes && submitted.length===4,'restore check sent or overwrote the saved draft')
  if (kind==='main') {
    let created, selected
    props.activeThread=undefined
    props.projectDefaultModelPick=modelPick
    props.onSelectThread=id=>{selected=id}
    delete bridge.bindDrafts
    bridge.createThread=() => new Promise(resolve => { created=resolve })
    generation++
    render()
    await until(()=>find('.chat-start-view #chat-input'),'new thread composer missing')
    await change(find('#chat-input'),'问题一')
    check(await chatRef.current.insertLibraryReference(docRef,'p'),'failed to add source to new project draft')
    await wait()
    await click(find('#btn-send'))
    await until(()=>created,'thread creation never started')
    check(find(sourceChip+' .composer-attachment__remove')?.disabled,'pending submit still allows source removal')
    chatRef.current.setComposerText('更新后的草稿')
    await wait()
    created(ok({threadId:'stale-thread'}))
    created=undefined
    await wait()
    check(!selected && submitted.length===4 && find('#chat-input').value==='更新后的草稿' && find(sourceChip),
      'stale creation sent an earlier draft')
    await click(find('#btn-send'))
    await until(()=>created,'second thread creation did not start')
    submitFault='thread-busy'
    created(ok({threadId:'new-thread'}))
    created=undefined
    await until(()=>find('.composer-notices')?.innerText.includes('等待'),'missing rejection on a new conversation')
    check(!selected && !created && submitted.length===4 && find(sourceChip),'rejected first request discarded the source or selected an empty conversation')
    submitFault=undefined
    await click(find('#btn-send'))
    check(!created,'retry left an extra empty conversation')
    await until(()=>selected==='new-thread','new ordinary thread was not selected after successful submission')
    check(submitted.length===5 && submitted[4].threadId==='new-thread' && submitted[4].text==='更新后的草稿' &&
      JSON.stringify(submitted[4].libraryRefs)===JSON.stringify([docRef]) && !find(sourceChip),'new thread lost the selected source')
    // Home invitations have no thread until the first create RPC completes.
    // Keep both ids on a lost receipt, but never send into a stale draft.
    const homeRef={current:null}, deliveries=[], visits=[]
    let createCount=0, releaseHome
    const invite='@小满 请讨论预算'
    const create=async()=>{ createCount++; return 'created-'+createCount }
    window.desktop.collaborate=async cmd=>{
      deliveries.push(cmd)
      if(deliveries.length===1) throw new Error('lost reply')
      return {ok:true,value:{revision:1}}
    }
    const renderHome=(make=create,thread)=>root.render(<I18nProvider><GroupComposer ref={homeRef} thread={thread}
      threads={[]} text={invite} host={modelPick} bots={[{id:'b',name:'小满',role:'reviewer'}]}
      rows={[{...modelPick,anthropicModelId:'same',pickKey:'same'}]} create={make} navigate={id=>visits.push(id)}
      focus={noop} locked={false}/></I18nProvider>)
    renderHome()
    await until(()=>homeRef.current,'missing home group')
    check(await homeRef.current.send(invite,false)==='blocked' && deliveries.length===1,'first home receipt not lost')
    await wait()
    check(await homeRef.current.send(invite,false)==='sent','retry not confirmed')
    check(createCount===1 && visits.join(',')==='created-1' && deliveries[0].threadId===deliveries[1].threadId &&
      deliveries[0].id===deliveries[1].id,'retry created another thread or another round')
    renderHome(()=>new Promise(resolve=>{releaseHome=resolve}))
    await wait()
    let current=true
    const opening=homeRef.current.send(invite,false,()=>current)
    await until(()=>releaseHome,'missing create for new intentional repeat')
    current=false
    const duplicate=homeRef.current.send(invite,false,()=>current)
    releaseHome('created-2')
    check(await opening==='blocked' && await duplicate==='blocked' && deliveries.length===2,'a stale or double-clicked home question was sent')
    const closed={id:'closed',projectId:'p',title:'closed'}
    const guest={...modelPick,bot:{id:'b',name:'小满'}}
    const closedItems=[{...message('prior','讨论结束','assistant'),group:{kind:'summary',closed:true,round:'closed-round',host:modelPick,members:[guest]}}]
    threadChatStore.set(closed.id,{model:'same',modelPick,items:closedItems})
    let firstDelivery
    window.desktop.collaborate=async cmd=>{
      if(cmd.kind!=='group') return {ok:true,value:{revision:1}}
      if (!firstDelivery) { firstDelivery=cmd;return undefined }
      check(cmd.id===firstDelivery.id && cmd.reopenAfter==='closed-round','retry lost the original reopening receipt after refreshed history')
      return {ok:true,value:{revision:2}}
    }
    renderHome(create,closed)
    await wait()
    check(await homeRef.current.send(invite,false)==='blocked' && firstDelivery?.reopenAfter==='closed-round','closed thread failed to start')
    threadChatStore.set(closed.id,prev=>({...prev,items:[...prev.items,{...message('next',invite),
      group:{kind:'request',round:firstDelivery.id,host:modelPick,members:firstDelivery.members}}]}))
    await wait()
    check(await homeRef.current.send(invite,false)==='sent','closed group receipt was not recovered')
    passed.push('PASS main · '+innerWidth+'px · first group receipt lost, same recipient retry and stale draft during creation')
    passed.push('PASS main · '+innerWidth+'px · guarded edits, busy and unknown delivery, attachment recovery, first-turn rejection and retry, draft version during creation')
  }
  passed.push('PASS '+kind+' · '+innerWidth+'px · grouped controls, permissions, @ references, message range, scope, menus, IME, stale reader, local commands, focus, expiry, cancellation, handoff, attachments, direct command, question, denial, stop, late stop, dsh retry, failed selection, image correction, legacy isolation, restore failed prompt')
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
  const diff={type:'file_diff',backendId:'codex',changeSetId:'diff',replaceFiles:true}
  const file={path:'/project/file.txt',relativePath:'file.txt',status:'modified',additions:901,deletions:0,truncated:true,
    hunks:[{oldStart:11,oldLines:0,newStart:12,newLines:901,lines:[{kind:'add',content:'new',newLineNumber:12}]}]}
  feed({...diff,files:[file]},'diff')
  feed({...diff,files:[file]},'diff')
  root.render(<I18nProvider><Transcript items={state.items}/></I18nProvider>)
  await until(()=>find('.file-diff-file'),'file preview unavailable')
  check(find('.file-diff-row__stats .file-diff-row__stat--add').textContent==='+901' &&
    find('.file-diff-line').textContent.includes('12') && find('.file-diff-file').textContent.includes('已截断'),
    'duplicate diff stats, missing line number or hidden truncation')
  feed({...diff,files:[]},'diff')
  root.render(<I18nProvider><Transcript items={state.items}/></I18nProvider>)
  await until(()=>!find('.file-diff-row'),'obsolete file preview survived empty snapshot')
  passed.push('PASS diff replacement, line numbers, truncation and clearing')
  return {ok:true,passed}
})().catch(e=>({ok:false,error:e.stack}))
