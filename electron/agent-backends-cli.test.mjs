import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = path.resolve(import.meta.dirname, '..')

function createTsLoader(overrides = {}) {
  const cache = new Map()
  const load = (absPath) => {
    if (cache.has(absPath)) return cache.get(absPath).exports
    const source = fs.readFileSync(absPath, 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: absPath,
    })
    const mod = { exports: {} }
    cache.set(absPath, mod)
    const dir = path.dirname(absPath)
    const localRequire = (specifier) => {
      if (overrides[specifier]) return overrides[specifier]
      if (specifier.startsWith('.')) {
        const candidate = path.resolve(dir, `${specifier}.ts`)
        if (fs.existsSync(candidate)) return load(candidate)
      }
      return require(specifier)
    }
    Function('exports', 'module', 'require', outputText)(mod.exports, mod, localRequire)
    return mod.exports
  }
  return load
}

const loadTs = createTsLoader({
  './safe-console': { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} },
  '../safe-console': { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} },
})

const { CodexBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/codex/adapter.ts'))
const { AntigravityBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/antigravity/adapter.ts'))
const { DeepSeekHarnessBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/deepseek-harness/adapter.ts'))
const {
  StdioJsonRpcClient,
  disposeAllStdioJsonRpcClients,
  getActiveStdioJsonRpcClientCount,
} = loadTs(path.resolve(root, 'electron/agent-backends/stdio-jsonrpc.ts'))

function writeExecutableScript(dir, name, body) {
  const filePath = path.join(dir, name)
  fs.writeFileSync(filePath, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 })
  return filePath
}

function makeTurnContext(overrides = {}) {
  const events = []
  const approvals = []
  const abortController = new AbortController()
  return {
    events,
    approvals,
    abortController,
    context: {
      requestId: 'req-1',
      assistantMessageId: 'assistant-req-1',
      threadId: 'thread-1',
      cwd: process.cwd(),
      permissionMode: 'default',
      effectivePermissionMode: 'default',
      prompt: 'hello cli',
      appendSystemPrompt: 'SYSTEM_CTX',
      payload: { text: 'hello cli' },
      attachments: [],
      agents: {},
      uiLocale: 'zh',
      abortSignal: abortController.signal,
      emit: (e) => events.push(e),
      requestPermission: async (req) => {
        approvals.push(req)
        return overrides.permissionDecision ?? { behavior: 'allow' }
      },
      requestUserQuestion: async () => ({ behavior: 'allow' }),
      checkRuntimeMutation: async () => overrides.mutationCheck ?? { allowed: true },
      notifyBeforeTool() {},
      notifyAfterTool() {},
      ...overrides,
    },
  }
}

test('AC-BACKEND-008 & AC-BACKEND-010: CodexBackendAdapter streams deltas, thinking, tools, diff, and bidirectional approval', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-codex-'))
  try {
    const script = writeExecutableScript(
      tmpDir,
      'mock-codex',
      `
      const readline = require('node:readline');
      const rl = readline.createInterface({ input: process.stdin });
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
      let pendingApproval = null;
      rl.on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.id && !msg.method && pendingApproval) {
          const decision = msg.result && msg.result.decision;
          send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { id: 'cmd-1', type: 'commandExecution', status: decision === 'accept' ? 'completed' : 'declined' } } });
          send({ jsonrpc: '2.0', method: 'turn/diff/updated', params: { diff: 'diff --git a/a.txt b/a.txt\\n--- a/a.txt\\n+++ b/a.txt\\n@@ -1 +1 @@\\n-old\\n+new\\n' } });
          send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: 'Hello from Codex! decision=' + decision } });
          send({ jsonrpc: '2.0', method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
          pendingApproval = null;
          return;
        }
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex-mock/1.0' } });
        } else if (msg.method === 'thread/start') {
          send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'codex-thread-99' } } });
        } else if (msg.method === 'turn/start') {
          send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-1' } } });
          send({ jsonrpc: '2.0', method: 'item/reasoning/summaryTextDelta', params: { delta: 'thinking...' } });
          send({ jsonrpc: '2.0', method: 'item/started', params: { item: { id: 'cmd-1', type: 'commandExecution', command: 'echo hi' } } });
          pendingApproval = true;
          send({ jsonrpc: '2.0', id: 9001, method: 'item/commandExecution/requestApproval', params: { itemId: 'cmd-1', command: 'echo hi', reason: 'Run shell command' } });
        }
      });
      `,
    )

    const adapter = new CodexBackendAdapter(() => ({
      enabled: true,
      executablePath: script,
      defaultModel: 'gpt-5.4',
      models: ['gpt-5.4'],
    }))

    const { context, events, approvals } = makeTurnContext()
    await adapter.runTurn(context)

    assert.equal(approvals.length, 1)
    assert.ok(events.some((e) => e.type === 'session_start' && e.sessionId === 'codex-thread-99' && e.backendId === 'codex'))
    assert.ok(events.some((e) => e.type === 'thinking_delta' && e.text === 'thinking...'))
    assert.ok(events.some((e) => e.type === 'tool_start' && e.toolUseId === 'cmd-1'))
    assert.ok(events.some((e) => e.type === 'tool_done' && e.toolUseId === 'cmd-1' && e.status === 'done'))
    assert.ok(events.some((e) => e.type === 'file_diff' && e.rewindable === false))
    assert.ok(events.some((e) => e.type === 'result' && e.result.includes('decision=accept')))
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('AC-BACKEND-008 & AC-BACKEND-010: AntigravityBackendAdapter handles ACP session/update and session/request_permission', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agy-'))
  try {
    const script = writeExecutableScript(
      tmpDir,
      'mock-agy',
      `
      if (process.argv.includes('--version')) { console.log('1.6.4'); process.exit(0) }
      const readline = require('node:readline');
      const rl = readline.createInterface({ input: process.stdin });
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
      let promptReqId = null;
      rl.on('line', (line) => {
        if (!line.trim()) return;
        const msg = JSON.parse(line);
        if (msg.id && !msg.method && promptReqId !== null) {
          const outcome = msg.result && msg.result.outcome && msg.result.outcome.optionId;
          send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Agy reply opt=' + outcome } } } });
          send({ jsonrpc: '2.0', id: promptReqId, result: { stopReason: 'end_turn' } });
          promptReqId = null;
          return;
        }
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        } else if (msg.method === 'session/new') {
          send({ jsonrpc:'2.0', method:'session/update', params:{sessionId:'agy-sess-1',
            update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'goal'},{name:'/goal'},{name:'grill-me'},{name:'bad command'}]}} });
          send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'agy-sess-1' } });
        } else if (msg.method === 'session/prompt') {
          if (!msg.params.prompt[0].text.startsWith('/goal <host_system_instructions>')) throw Error('goal prefix lost');
          promptReqId = msg.id;
          send({ jsonrpc:'2.0', method:'session/update', params:{sessionId:'agy-sess-1',
            update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'goal'},{name:'learn'}]}} });
          send({ jsonrpc:'2.0', method:'session/update', params:{sessionId:'another-session',
            update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'wrong-session'}]}} });
          send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'agy-thought' } } } });
          send({ jsonrpc: '2.0', id: 777, method: 'session/request_permission', params: { toolCall: { toolCallId: 'tc-1', kind: 'bash', title: 'Run test' }, options: [{ optionId: 'reject_forever', kind: 'reject_always' }, { optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'reject_once', kind: 'reject_once' }] } });
        }
      });
      `,
    )

    const adapter = new AntigravityBackendAdapter(() => ({
      enabled: true,
      executablePath: script,
      defaultModel: 'gemini-3-pro',
      models: ['gemini-3-pro'],
    }))

    const { context, events, approvals } = makeTurnContext({ goalRequested: true, permissionDecision: { behavior: 'deny', message: 'no' } })
    await adapter.runTurn(context)

    assert.equal(approvals.length, 1)
    assert.ok(events.some((e) => e.type === 'session_start' && e.sessionId === 'agy-sess-1' && e.backendId === 'antigravity'))
    assert.deepEqual(events.find(e=>e.type==='session_start').slashCommands, ['goal', 'grill-me'])
    const query = { threadId: context.threadId, sessionId: 'agy-sess-1' }
    assert.deepEqual((await adapter.getStatus(query)).slashCommands, ['goal', 'learn'])
    assert.equal((await adapter.getStatus({...query,sessionId:'other'})).slashCommands, undefined)
    assert.equal((await adapter.getStatus({...query,threadId:'other'})).slashCommands, undefined)
    await adapter.resetThread(context.threadId)
    assert.equal((await adapter.getStatus(query)).slashCommands, undefined)
    assert.ok(events.some((e) => e.type === 'thinking_delta' && e.text === 'agy-thought'))
    assert.ok(events.some((e) => e.type === 'result' && e.result.includes('opt=reject_once')))
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('AC-BACKEND-018: StdioJsonRpcClient cleans up child processes on crash and app quit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-crash-'))
  try {
    const sleeper = writeExecutableScript(tmpDir, 'sleeper', `setInterval(() => {}, 10000);`)
    const client = new StdioJsonRpcClient({
      command: sleeper,
      args: [],
      killGraceMs: 300,
    })
    assert.equal(getActiveStdioJsonRpcClientCount(), 1)
    await disposeAllStdioJsonRpcClients()
    assert.equal(getActiveStdioJsonRpcClientCount(), 0)
    assert.equal(client.isClosed, true)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

// 真正经 stdio 传送请求，检查适配器最终写出的字段、先后顺序和终态。
async function exercise(Adapter, server, overrides = {}, verify = () => {}, handleThreadStart = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-rpc-'))
  try {
    const script = writeExecutableScript(dir, 'cli', `
      const send = value => console.log(JSON.stringify(value))
      const answer = (id, result) => send({id,result})
      const notify = (method, params) => send({method,params})
      require('node:fs').writeFileSync(__dirname + '/argv', JSON.stringify(process.argv.slice(2)))
      const receive = (${server.toString()})()
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        require('node:fs').appendFileSync(__dirname + '/wire', line + '\\n')
        const m = JSON.parse(line)
        if (m.method === 'initialize') answer(m.id, {userAgent:'fixture', protocolVersion:1, serverInfo:{name:'deepseek-harness-sdk-runtime'}})
        else if (!${handleThreadStart} && m.method === 'thread/start') answer(m.id,{thread:{id:'fresh'}})
        else if (m.method === 'session/new') answer(m.id,{sessionId:'new'})
        else if (m.method === 'shutdown') answer(m.id,{})
        else receive(m)
      })
    `)
    const adapter = new Adapter(() => ({ enabled:true, executablePath:script, defaultModel:'model', models:['model'], profile:'sdk' }))
    const run = makeTurnContext(overrides)
    const timeout = setTimeout(() => run.abortController.abort(), 5000)
    try { await adapter.runTurn(run.context) } finally { clearTimeout(timeout) }
    const wire = fs.readFileSync(path.join(dir,'wire'),'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(getActiveStdioJsonRpcClientCount(),0)
    verify(wire,run,JSON.parse(fs.readFileSync(path.join(dir,'argv'),'utf8')))
    return run.events
  } finally { fs.rmSync(dir,{recursive:true, force:true}) }
}

const textFile = {kind:'text',name:'file.txt',text:'  TEXT-771\n',path:'/private/original',size:11}
test('AC-HARNESS-003/010/016 dsh admission, wait, resume, attachments and one-shot approval', async () => {
  for (const sessionId of [undefined,'existing']) {
    const events = await exercise(DeepSeekHarnessBackendAdapter, () => {
      let wait, sid
      return m => {
        if (m.method === 'session/resume') answer(m.id,{})
        if (m.method === 'session/prompt') {
          sid = m.params.sessionId
          answer(m.id,{messageId:'queued'})
        }
        if (m.method === 'session/wait') {
          wait = m.id
          send({id:55,method:'approval/request',params:{callId:'a',toolName:'bash',sessionId:sid}})
        }
        if (m.id === 55 && m.result) {
          const emit = (type,data) => notify('session.event',{sessionId:sid,event:{type,data}})
          emit('assistant/message',{message:{content:[{type:'text',text:m.result.outcome}]}})
          emit('turn/end',{reason:{kind:'completed'}})
          answer(wait,{})
        }
      }
    }, { sessionId, permissionDecision:sessionId ? {behavior:'deny'} : {behavior:'allow'},
      attachments:[textFile,{kind:'image',name:'pic.png',mimeType:'image/png',base64:'AAAA'}] }, (wire,run) => {
      const init = wire[0].params
      assert.deepEqual(init,{cwd:process.cwd(),provider:'deepseek-official',model:'model',approvalRequests:true})
      assert.equal(wire.some(m => m.method === 'session/resume'),Boolean(sessionId))
      const prompt = wire.find(m => m.method === 'session/prompt').params
      assert.equal(prompt.sessionId,sessionId ?? run.events[0].sessionId)
      assert.ok(prompt.contentBlocks[0].text.endsWith('file.txt\n  TEXT-771\n'))
      assert.deepEqual(prompt.contentBlocks[1],{type:'image',data:'AAAA',mimeType:'image/png',name:'pic.png'})
      assert.equal(run.approvals.length,1)
    })
    assert.deepEqual(events.map(e=>e.type),['session_start','assistant_delta','result'])
    assert.equal(events.at(-1).result,sessionId ? 'rejected' : 'allowed-once')
  }
})

test('AC-HARNESS-010/014 agy selects exact once or cancels even with permanent options first', async () => {
  for (const [behavior, expected] of [['allow','once'],['deny','no']]) {
    await exercise(AntigravityBackendAdapter, () => {
      let id
      return m => {
        if (m.method === 'session/prompt') {
          id=m.id
          const permanent = [{kind:'allow_always',optionId:'all'},{kind:'reject_always',optionId:'none'}]
          send({id:700,method:'session/request_permission',params:{options:permanent}})
          send({id:701,method:'session/request_permission',params:{options:[...permanent,{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'no'}]}})
        }
        if (m.id === 701) answer(id,{stopReason:'end_turn'})
      }
    }, {prompt:'',attachments:[textFile],permissionDecision:{behavior}}, (wire,{events}) => {
      assert.equal(wire.find(m=>m.id===700).result.outcome.outcome,'cancelled')
      assert.equal(wire.find(m=>m.id===701).result.outcome.optionId,expected)
      assert.match(wire.find(m=>m.method==='session/prompt').params.prompt[0].text,/file.txt\n  TEXT-771\n$/)
      assert.equal(events.at(-1).type,'result')
    })
  }
})

test('AC-HARNESS-015/016 Codex maps question IDs and only grants explicitly requested turn permissions', async () => {
  for (const behavior of ['allow','deny']) {
    const events = await exercise(CodexBackendAdapter, () => m => {
      if (m.method==='turn/start') {
        answer(m.id,{turn:{id:'turn'}})
        send({id:50, method:'item/tool/requestUserInput',params:{questions:[{id:'q',header:'A',question:'Pick',options:[{label:'Blue',description:'color'}]}]}})
      }
      if (m.id===50) send({id:51,method:'item/permissions/requestApproval',params:{permissions:{network:{enabled:true}}}})
      if (m.id===51) notify('turn/completed',{turn:{status:'completed'}})
    },{permissionDecision:{behavior},requestUserQuestion: async ({questions})=>{
      assert.equal(questions[0].options[0].label,'Blue')
      return {behavior:'allow',updatedInput:{answers:{Pick:'Blue'}}}
    }},wire=>{
      assert.deepEqual(wire.find(m=>m.id===50).result,{answers:{q:{answers:['Blue']}}})
      assert.deepEqual(wire.find(m=>m.id===51).result,{permissions:behavior==='allow'?{network:{enabled:true}}:{},scope:'turn'})
    })
    assert.equal(events.at(-1).type,'result')
  }
})

test('AC-HARNESS-010/013/018/019 Codex retries expired resume once, retains partial output and ignores late completion', async () => {
  const events = await exercise(CodexBackendAdapter, () => m => {
    if(m.method==='thread/resume') send({id:m.id,error:{code:-32600,message:'no rollout found for thread id 154bcf23-f18f-4bfe-93d5-165ec0ab8561'}})
    if(m.method==='turn/start'){
      answer(m.id,{turn:{id:'new'}})
      notify('item/agentMessage/delta',{delta:'partial'})
      notify('turn/completed',{turn:{status:'interrupted'}})
      notify('turn/completed',{turn:{status:'completed'}})
    }
  },{sessionId:'old',freshPrompt:'history\nnow',attachments:[textFile]},wire=>{
    assert.equal(wire.filter(m=>m.method==='thread/resume').length,1)
    const turns=wire.filter(m=>m.method==='turn/start')
    assert.equal(turns.length,1)
    const text=turns[0].params.input[0].text
    for(const token of ['history','file.txt','TEXT-771']) assert.equal(text.split(token).length,2)
    assert.ok(!text.includes('/private/'))
  })
  assert.deepEqual(events.map(e=>e.type),['session_start','assistant_delta','error'])
  assert.match(events.at(-1).message,/中断/)
})

test('AC-HARNESS-001/018 CLI version alone is insufficient, handshake exit does not crash host', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'handshake-'))
  try {
    const executablePath=writeExecutableScript(dir,'exit-early',"if(process.argv[2]==='--version') console.log('cli 0.1');else process.exit(3)")
    const { testCliBackendAvailability }=loadTs(path.resolve(root,'electron/agent-backend-settings.ts'))
    const result=await testCliBackendAvailability({backendId:'codex',executablePath})
    assert.equal(result.version,'cli 0.1')
    assert.equal(result.handshake,'failed')
    assert.equal(result.available,false)
    const {context,events}=makeTurnContext()
    await new CodexBackendAdapter(()=>({enabled:true,executablePath,models:['m']})).runTurn(context)
    assert.deepEqual(events.map(e=>e.type),['error'])
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
})

test('AC-HARNESS-017 stop writes the pending refusal before EOF on all three transports', async () => {
  for (const Adapter of [CodexBackendAdapter,AntigravityBackendAdapter,DeepSeekHarnessBackendAdapter]) {
    const abort = new AbortController()
    await exercise(Adapter, () => m => {
      if(m.method==='turn/start'){
        answer(m.id,{turn:{id:'t'}})
        send({id:333,method:'item/commandExecution/requestApproval',params:{itemId:'tool'}})
      } else if(m.method==='session/prompt' && m.params.contentBlocks){
        answer(m.id,{messageId:'m'})
        send({id:333,method:'approval/request',params:{toolName:'bash',callId:'tool'}})
        // Simulate a busy CLI which only reads the refusal after the next scheduling slice.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
      } else if(m.method==='session/prompt'){
        send({id:333,method:'session/request_permission',params:{options:[{kind:'allow_once',optionId:'a'}]}})
      }
    },{abortSignal:abort.signal, requestPermission:async()=>{
      abort.abort()
      await new Promise(resolve=>setTimeout(resolve,20))
      return {behavior:'deny'}
    }}, (wire,{events})=>{
      const reply=wire.find(m=>m.id===333)?.result
      assert.deepEqual(reply, Adapter===CodexBackendAdapter?{decision:'decline'}:
        Adapter===AntigravityBackendAdapter?{outcome:{outcome:'cancelled'}}:{outcome:'cancelled'})
      assert.equal(events.some(e=>e.type==='result'),false)
    })
  }
})

test('AC-HARNESS-015 unknown Codex requests fail closed',async()=>{
  const events=await exercise(CodexBackendAdapter,()=>m=>{
    if(m.method==='turn/start'){
      answer(m.id,{turn:{id:'t'}})
      send({id:'unknown',method:'unknown/requestApproval',params:{}})
    }
  },{},(wire,{approvals})=>{
    assert.ok(wire.find(m=>m.id==='unknown')?.error)
    assert.equal(approvals.length,0)
  })
  assert.equal(events.at(-1).type,'error')
})

test('AC-HARNESS-015 unsupported secret questions end without waiting for a response', async () => {
  let questions = 0
  const events = await exercise(CodexBackendAdapter, () => m => {
    if (m.method === 'turn/start') {
      answer(m.id, {turn:{id:'t'}})
      send({id:90,method:'item/tool/requestUserInput',params:{questions:[{id:'q',question:'Secret',isSecret:true}]}})
    }
  }, {requestUserQuestion: async () => { questions++; return {behavior:'deny'} }}, wire => {
    assert.ok(wire.find(m => m.id === 90)?.error)
    assert.equal(questions, 0)
  })
  assert.equal(events.at(-1).type,'error')
})

test('AC-HARNESS-004/011 startup checks reject invalid profiles and oversized attachments without admission', async()=>{
  const {createDshCheck,validateChatSelection}=loadTs(path.resolve(root,'electron/chat-preflight.ts'))
  const pick={providerId:'deepseek-harness',backendId:'deepseek-harness',anthropicModel:'deepseek-flash'}
  const config={profile:'bad',enabled:true,models:[pick.anthropicModel],defaultModel:pick.anthropicModel,executablePath:''}
  const read=()=>({backends:{'deepseek-harness':config}})
  const check=createDshCheck(read,async ({profile})=>({available:profile==='sdk',reason:'bad profile'}))
  assert.equal(await check(pick),'bad profile')
  config.profile='sdk'
  assert.equal(await check(pick),undefined)
  const huge={...textFile,text:'文'.repeat(180000)}
  assert.match(validateChatSelection({modelPick:pick,attachments:[huge]}, {},read()),/file.txt/)
  assert.equal(validateChatSelection({modelPick:pick,attachments:[textFile]}, {},read()),undefined)
})
test('AC-CMP-02 Codex resets the reviewer and sandbox on start, resume and each turn', async () => {
  for(const [mode,sessionId,runtime,reviewer,sandbox] of [
    ['auto',undefined,false,'auto_review','workspace-write'],
    ['auto','saved',false,'auto_review','workspace-write'],
    ['default','saved',false,'user','read-only'],
    ['plan','saved',true,'user','read-only'],
    ['acceptEdits',undefined,true,'user','workspace-write'],
  ]) {
    const events=await exercise(CodexBackendAdapter,()=>m=>{
      if(m.method==='thread/resume')answer(m.id,{thread:{id:'saved'}})
      if(m.method==='turn/start'){
        answer(m.id,{turn:{id:'turn'}})
        notify('turn/completed',{turn:{status:'completed'}})
      }
    },{sessionId,effectivePermissionMode:mode,runtimeRoot:runtime?process.cwd():undefined},wire=>{
      const open=wire.find(row=>row.method===(sessionId?'thread/resume':'thread/start')).params
      const turn=wire.find(row=>row.method==='turn/start').params
      assert.equal(open.approvalsReviewer,reviewer)
      assert.equal(turn.approvalsReviewer,reviewer)
      assert.equal(open.sandbox,sandbox)
      assert.equal(turn.approvalPolicy,'on-request')
      if(sandbox==='read-only')assert.deepEqual(turn.sandboxPolicy,{type:'readOnly'})
      else if(runtime)assert.deepEqual(turn.sandboxPolicy,{type:'workspaceWrite',writableRoots:[process.cwd()]})
    })
    assert.equal(events.at(-1).type,'result')
  }
})

test('AC-CMP-02 Antigravity restores the requested approval mode before a resumed prompt',async()=>{
  for(const [desired,actual] of [['plan','plan'],['auto','default']]){
    const events=await exercise(AntigravityBackendAdapter,()=>{
      const modes=value=>({configOptions:[{id:'mode',currentValue:value,options:[{value:'plan'},{value:'default'},{value:'accept-edits'}]}]})
      return m=>{
        if(m.method==='session/load')answer(m.id,modes('accept-edits'))
        if(m.method==='session/set_config_option')answer(m.id,modes(m.params.value))
        if(m.method==='session/prompt')answer(m.id,{stopReason:'end_turn'})
      }
    },{sessionId:'restored',effectivePermissionMode:desired},wire=>{
      const changed=wire.findIndex(r=>r.method==='session/set_config_option')
      assert.ok(changed>=0 && changed<wire.findIndex(r=>r.method==='session/prompt'))
      assert.deepEqual(wire[changed].params,{sessionId:'restored',configId:'mode',value:actual})
    })
    assert.equal(events.find(row=>row.type==='session_start').permissionMode,actual)
    assert.equal(events.at(-1).type,'result')
  }
})

test('AC-CMP-02 legacy ACP uses advertised modes and never keeps a restored Auto when asking', async () => {
  for (const [requested, actual] of [['default','default'], ['auto','auto']]) {
    const events = await exercise(AntigravityBackendAdapter, () => m => {
      if (m.method === 'session/load') answer(m.id, { modes: {
        currentModeId:'accept-edits', availableModes:[{id:'auto'}, {id:'default'}, {id:'accept-edits'}],
      } })
      if (m.method === 'session/set_mode') answer(m.id, {})
      if (m.method === 'session/prompt') answer(m.id, { stopReason:'end_turn' })
    }, { sessionId:'restored', effectivePermissionMode:requested }, wire => {
      const changed = wire.findIndex(r => r.method === 'session/set_mode')
      assert.ok(changed >= 0 && changed < wire.findIndex(r => r.method === 'session/prompt'))
      assert.deepEqual(wire[changed].params, { sessionId:'restored', modeId:actual })
    })
    assert.equal(events.find(row=>row.type==='session_start').permissionMode, actual)
    assert.equal(events.at(-1).type,'result')
  }
})

test('AC-CMP-02 DSH requests human approval for unsupported auto and refuses plan mutations',async()=>{
  for(const [mode,expected,count] of [['default','read-only:allowed-once',1],['auto','read-only:allowed-once',1],
    ['plan','read-only:rejected',0],['acceptEdits','workspace-write:allowed-once',0]]){
    const events=await exercise(DeepSeekHarnessBackendAdapter,()=>{
      let wait,sid
      return m=>{
        if(m.method==='session/prompt'){sid=m.params.sessionId;answer(m.id,{messageId:'queued'})}
        if(m.method==='session/wait'){
          wait=m.id
          send({id:99,method:'approval/request',params:{callId:'a',toolName:'write_file',sessionId:sid}})
        }
        if(m.id===99 && m.result){
          const text=process.env.DSH_PERMISSION_MODE+':'+m.result.outcome
          const emit=(type,data)=>notify('session.event',{sessionId:sid,event:{type,data}})
          emit('assistant/message',{message:{content:[{type:'text',text}]}})
          emit('turn/end',{reason:{kind:'completed'}})
          answer(wait,{})
        }
      }
    },{effectivePermissionMode:mode},(_,run)=>assert.equal(run.approvals.length,count))
    assert.equal(events.at(-1).result,expected)
  }
})

test('AC-PAPP-003 Codex explicitly forwards attached roots only for workspace-write turns, preserving read-only and Runtime fences', async () => {
  const extra = ['/folder A', '/folder B']
  for (const [effectivePermissionMode, runtimeRoot, expected] of [
    ['auto', undefined, { type: 'workspaceWrite', writableRoots: [process.cwd(), ...extra] }],
    ['plan', undefined, { type: 'readOnly' }],
    ['default', undefined, { type: 'readOnly' }],
    ['acceptEdits', process.cwd(), { type: 'workspaceWrite', writableRoots: [process.cwd()] }],
  ]) {
    const events = await exercise(CodexBackendAdapter, () => m => {
      if (m.method === 'turn/start') {
        answer(m.id, { turn: { id: 'turn' } })
        notify('turn/completed', { turn: { status: 'completed' } })
      }
    }, { effectivePermissionMode, runtimeRoot, additionalDirectories: extra }, wire => {
      const turn = wire.find(row => row.method === 'turn/start').params
      assert.deepEqual(turn.sandboxPolicy, expected)
      assert.equal(turn.approvalPolicy, 'on-request')
    })
    assert.equal(events.at(-1).type, 'result')
  }
})

test('AC-PAPP-003 agy acp repeats --add-dir for independent paths, and does not extend a development workspace', async () => {
  for (const runtimeRoot of [undefined, process.cwd()]) {
    const events = await exercise(AntigravityBackendAdapter, () => m => {
      if (m.method === 'session/prompt') answer(m.id, { stopReason: 'end_turn' })
    }, { additionalDirectories: ['/folder A', '/folder B'], runtimeRoot }, (wire, _, argv) => {
      assert.deepEqual(argv, runtimeRoot ? ['acp'] : ['acp','--add-dir','/folder A','--add-dir','/folder B'])
      assert.equal(wire.find(row => row.method === 'session/new').params.cwd, process.cwd())
    })
    assert.equal(events.at(-1).type, 'result')
  }
})

test('Codex native library tool is scoped to the active turn, including resume, and keeps raw excerpts out of the timeline', async () => {
  for (const sessionId of [undefined, 'existing']) {
    const calls = []
    const events = await exercise(CodexBackendAdapter, () => {
      let threadId = 'fresh'
      return m => {
        if (m.method === 'thread/resume') {
          threadId = m.params.threadId
          answer(m.id, {thread:{id:threadId}})
        }
        if (m.method === 'turn/start') {
          answer(m.id, {turn:{id:'this-turn'}})
          const request = {threadId, turnId:'this-turn', tool:'agentos_library', namespace:null, arguments:{op:'search',query:'synthetic'}}
          const item = {type:'dynamicToolCall', id:'one', tool:request.tool, arguments:request.arguments}
          notify('item/started', {threadId, item})
          for (const [id, patch] of [
            ['child',{threadId:'subagent'}], ['stale',{turnId:'old'}], ['missing',{turnId:undefined}],
            ['namespace',{namespace:'other'}], ['unsafe',{arguments:{op:'read',id:'doc',path:'/private'}}],
            ['malformed',{arguments:{op:'read',id:'doc',start:0}}], ['one',{}],
          ]) send({ id, method:'item/tool/call', params:{...request,callId:id,...patch} })
        }
        if (m.id === 'one') {
          notify('item/completed', {threadId,item:{type:'dynamicToolCall',id:'one',tool:'agentos_library',contentItems:m.result?.contentItems,success:m.result?.success}})
          notify('item/agentMessage/delta',{threadId,delta:'answer'})
          notify('turn/completed',{threadId,turn:{id:'this-turn',status:'completed'}})
        }
      }
    }, {
      sessionId, libraryDispatch:async command => { calls.push(command); return {snippet:'PRIVATE_RESULT'} },
    }, (wire,run) => {
      const thread = wire.find(m => m.method === (sessionId ? 'thread/resume' : 'thread/start'))
      if (sessionId) assert.equal(thread.params.dynamicTools, undefined)
      else {
        assert.deepEqual(thread.params.dynamicTools.map(t=>t.name), ['agentos_library'])
        assert.doesNotMatch(JSON.stringify(thread.params.dynamicTools), /PRIVATE_RESULT|synthetic|private\//)
      }
      for (const id of ['child','stale','missing','namespace','unsafe','malformed']) {
        assert.equal(wire.find(m => m.id === id)?.result?.success, false, id)
      }
      assert.deepEqual(wire.find(m => m.id === 'one').result,
        {success:true, contentItems:[{type:'inputText',text:'{"snippet":"PRIVATE_RESULT"}'}]})
      assert.equal(run.approvals.length, 0)
    })
    assert.deepEqual(calls, [{op:'search',query:'synthetic'}])
    assert.equal(events.at(-1).result, 'answer')
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_RESULT|synthetic/)
  }
})

test('Codex retired library tools deny reads without ending the session, and unsupported tools downgrade before any turn is sent', async () => {
  for (const state of ['revoked', 'disabled', 'unsupported', 'error']) {
    let count = 0
    const events = await exercise(CodexBackendAdapter, () => {
      let id = 'fresh'
      return m => {
        if (m.method === 'thread/resume') {
          id = m.params.threadId
          answer(m.id,{thread:{id}})
        }
        if (m.method === 'thread/start') {
          if (m.params.dynamicTools) send({id:m.id,error:{code:-32602,message:'unknown field dynamicTools'}})
          else answer(m.id,{thread:{id}})
        }
        if (m.method === 'turn/start') {
          answer(m.id,{turn:{id:'t'}})
          send({id:'denied',method:'item/tool/call',params:{threadId:id,turnId:'t',namespace:null,tool:'agentos_library',callId:'denied',arguments:{op:'list'}}})
        }
        if (m.id === 'denied') {
          notify('item/agentMessage/delta',{threadId:id,delta:'proceed'})
          notify('turn/completed',{threadId:id,turn:{id:'t',status:'completed'}})
        }
      }
    }, {
      sessionId:state === 'revoked' || state === 'error' ? 'old' : undefined,
      libraryDispatch: state === 'revoked' || state === 'disabled' ? undefined : async () => { count++; throw Error('/private/document.md') },
    }, wire => {
      const starts = wire.filter(m=>m.method==='thread/start')
      if (state === 'unsupported') assert.equal(starts.length, 2)
      if (state === 'disabled') assert.equal(starts[0].params.dynamicTools, undefined)
      assert.equal(wire.filter(m=>m.method==='turn/start').length, 1)
      const reply = wire.find(m=>m.id==='denied')?.result
      assert.equal(reply?.success, false)
      assert.doesNotMatch(JSON.stringify(reply), /private|document\.md/)
    }, true)
    assert.equal(count, state === 'error' ? 1 : 0)
    assert.equal(events.at(-1).result, 'proceed')
  }
})

test('Codex project tool rejects other turns and keeps excerpts off the timeline', async () => {
  for (const sessionId of [undefined,'existing']) {
    const calls=[]
    const events=await exercise(CodexBackendAdapter,()=>{
      let threadId='fresh'
      return m=>{
        if(m.method==='thread/resume'){threadId=m.params.threadId;answer(m.id,{thread:{id:threadId}})}
        if(m.method==='turn/start'){
          answer(m.id,{turn:{id:'current'}})
          const request={threadId,turnId:'current',tool:'agentos_projects',arguments:{op:'projects'}}
          for(const [id,patch] of [['child',{threadId:'child'}],['old',{turnId:'old'}],['allowed',{}]])
            send({id,method:'item/tool/call',params:{...request,callId:id,...patch}})
        }
        if(m.id==='allowed'){
          notify('item/completed',{threadId,item:{type:'dynamicToolCall',id:'allowed',tool:'agentos_projects',contentItems:m.result.contentItems}})
          notify('item/agentMessage/delta',{threadId,delta:'answer'})
          notify('turn/completed',{threadId,turn:{id:'current',status:'completed'}})
        }
      }
    },{sessionId,projectLookup:async c=>{calls.push(c);return ['PRIVATE_DIRECTORY']}},wire=>{
      if(!sessionId) assert.deepEqual(wire.find(m=>m.method==='thread/start').params.dynamicTools.map(t=>t.name),['agentos_projects'])
      for(const id of ['child','old']) assert.equal(wire.find(m=>m.id===id).result.success,false)
      assert.equal(wire.find(m=>m.id==='allowed').result.success,true)
    })
    assert.deepEqual(calls,[{op:'projects'}])
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE_DIRECTORY/)
  }
})
