/** Launch the real adapters against a loopback-only synthetic model. No user profiles or paid requests. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, readdirSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'

const root = resolve(import.meta.dirname,'..')
const require = createRequire(import.meta.url)
const temp = mkdtempSync(join(tmpdir(),'agentos-tool-check-'))
const secret = 'sk-synthetic-' + randomUUID()
const model = 'deepseek-v4-pro'
const calls = []
const reply = 'fixture pong'
const server = createServer(async(req,res) => {
  const parts = []
  for await (const data of req) parts.push(data)
  const body = JSON.parse(Buffer.concat(parts).toString())
  const authorized = req.headers.authorization === 'Bearer ' + secret
  calls.push({path:req.url,model:body.model,authorized,stream:body.stream})
  if (!authorized || body.model !== model) { res.writeHead(401).end();return }
  if (req.url==='/v1/messages/count_tokens') {
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({input_tokens:12}));return
  }
  if (req.url==='/v1/messages' && !body.stream) {
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({id:'msg_test',type:'message',role:'assistant',
      model,content:[{type:'text',text:reply}],stop_reason:'end_turn',usage:{input_tokens:12,output_tokens:2}}));return
  }
  if (!body.stream && (req.url==='/responses' || req.url==='/chat/completions')) {
    const data = req.url==='/responses' ? {id:'resp_test',model,status:'completed',output:[]}
      : {id:'cmpl_test', model, choices:[{message:{role:'assistant',content:reply}}]}
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data))
    return
  }
  res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'})
  const event = (type, data) => res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')
  if (req.url==='/v1/messages') {
    const usage={input_tokens:12,output_tokens:2}
    event('message_start',{message:{id:'msg_test',type:'message',role:'assistant',model,content:[],stop_reason:null,stop_sequence:null,usage}})
    event('content_block_start',{index:0,content_block:{type:'text',text:''}})
    event('content_block_delta',{index:0,delta:{type:'text_delta',text:reply}})
    event('content_block_stop',{index:0})
    event('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage})
    event('message_stop',{})
  } else if (req.url==='/responses') {
    const base={id:'resp_fixture',object:'response',created_at:Math.floor(Date.now()/1000),model}
    const item={type:'message',id:'msg_fixture',role:'assistant',content:[{type:'output_text',text:reply,annotations:[]}],status:'completed'}
    event('response.created',{sequence_number:0,response:{...base,status:'in_progress',output:[]}})
    event('response.output_item.added',{sequence_number:1,output_index:0,item:{...item,content:[],status:'in_progress'}})
    event('response.content_part.added',{sequence_number:2,output_index:0,content_index:0,item_id:item.id,part:{type:'output_text',text:'',annotations:[]}})
    event('response.output_text.delta',{sequence_number:3,output_index:0,content_index:0,item_id:item.id,delta:reply})
    event('response.output_text.done',{sequence_number:4,output_index:0,content_index:0,item_id:item.id,text:reply})
    event('response.output_item.done',{sequence_number:5,output_index:0,item})
    event('response.completed',{sequence_number:6,response:{...base,status:'completed',output:[item],usage:{input_tokens:12,output_tokens:2,total_tokens:14}}})
  } else if (req.url === '/chat/completions') {
    for (const [delta,finish_reason] of [[{role:'assistant',content:reply},null],[{},'stop']]) {
      res.write('data: '+JSON.stringify({id:'chatcmpl-fixture',model,created:1,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n')
    }
    res.write('data: [DONE]\n\n')
  }
  res.end()
})

function load(file) {
  const output = buildSync({entryPoints:[resolve(root,file)],bundle:true,write:false,platform:'node',format:'cjs',packages:'external'})
  const mod = {exports:{}}
  Function('module','exports','require',output.outputFiles[0].text)(mod,mod.exports,require)
  return mod.exports
}
try {
  const path = process.env.PATH
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env,{HOME:temp,PATH:path,USER:'fixture',LANG:'en_US.UTF-8',TMPDIR:temp,
    CODEX_HOME:join(temp,'codex'),CLAUDE_CONFIG_DIR:join(temp,'claude'),DSH_HOME:join(temp,'dsh'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_TELEMETRY:'1',DSH_TELEMETRY:'false'})
  for (const dir of ['codex','claude','workspace']) mkdirSync(join(temp,dir))
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  const baseUrl='http://127.0.0.1:'+server.address().port
  const { ClaudeAgentSettingsStore }=load('electron/claude-agent-settings.ts')
  const vault = new Map()
  const store=new ClaudeAgentSettingsStore(temp,{safeStorage:{
    isEncryptionAvailable:()=>true,encryptString(s){const idx=randomUUID();vault.set(idx,s);return Buffer.from(idx)},
    decryptString:b=>vault.get(b.toString()),
  }})
  const {ClaudeCodeBackendAdapter}=load('electron/agent-backends/claude-code/adapter.ts')
  const {CodexBackendAdapter}=load('electron/agent-backends/codex/adapter.ts')
  const {DeepSeekHarnessBackendAdapter}=load('electron/agent-backends/deepseek-harness/adapter.ts')
  const config=()=>({enabled:true,executablePath:'',defaultModel:'other',models:['other'],profile:'sdk'})
  const adapters=[
    new ClaudeCodeBackendAdapter({appRoot:root,resolveTool:config,resolveConfig:p=>store.resolve(p),resolveAgentModeSettings:async()=>undefined,
      resolveWebSearchSettings:async()=>({mode:'off'})}),
    new CodexBackendAdapter(config,p=>store.resolveCli(p)),
    new DeepSeekHarnessBackendAdapter(config,p=>store.resolveCli(p)),
  ]
  const verifyAndSave = async protocol => {
    const account={id:'fixture',name:'Fixture',apiKey:secret,baseUrl,authMode:'authToken',protocol,
      responsesBaseUrl:protocol==='both'?baseUrl:'',model,sharedModels:[{id:model,protocols:[],supportsImages:false}]}
    const verification = await store.testProvider(account)
    assert.equal(verification.ok,true)
    assert.deepEqual(verification.models[0].protocols,protocol==='both'?['anthropic','responses']:[protocol])
    const snapshot=store.save({providers:[{...account,sharedModels:verification.models}]})
    assert.equal(snapshot.settings.providers[0].id,account.id)
    assert.ok(!JSON.stringify(snapshot).includes(secret))
  }
  // Each of the three tools must use the very same saved record and key.
  await verifyAndSave('both')
  for (const tool of adapters) {
    if (process.argv[2] && process.argv[2] !== tool.id) continue
    for (const protocol of tool.id==='deepseek-harness' ? ['both','responses','chat'] : ['both']) {
      if (protocol !== 'both') await verifyAndSave(protocol)
      let sessionId
      for (let turn=0;turn<2;turn++) {
        const events=[]
        const start=calls.length
        const controller=new AbortController()
        const timer=setTimeout(()=>controller.abort(),30_000)
        try {
          await tool.runTurn({
            modelPick:{backendId:tool.id,providerId:'fixture',anthropicModel:model},sessionId,
            cwd:join(temp,'workspace'),requestId:randomUUID(),threadId:'test-'+protocol,assistantMessageId:randomUUID(),
            abortSignal:controller.signal,prompt:'Reply pong. Do not call tools.',payload:{text:'ping'},agents:{},attachments:[],
            permissionMode:'default',effectivePermissionMode:'default',emit:e=>events.push(e),uiLocale:'en',
            requestPermission:async()=>({behavior:'deny'}),requestUserQuestion:async()=>({behavior:'deny'}),
            checkRuntimeMutation:async()=>({allowed:false}),notifyBeforeTool(){},notifyAfterTool(){},
          })
        } finally { clearTimeout(timer) }
        assert.ok(!JSON.stringify(events).includes(secret))
        const path=tool.id==='codex'||protocol==='responses'?'/responses':protocol==='chat'?'/chat/completions':'/v1/messages'
        const turnCalls=calls.slice(start)
        const error=events.find(e=>e.type==='error')
        console.info(tool.id,protocol,turn+1,turnCalls,events.map(e=>e.type),error?.message?.slice(0,600) ?? '')
        assert.ok(turnCalls.some(c=>c.path===path && c.stream) && turnCalls.every(c=>c.model===model&&c.authorized&&(c.path===path || (path==='/v1/messages' && c.path===path+'/count_tokens'))), 'wrong model, protocol or key')
        assert.ok(!error && events.some(e=>e.type==='result' && e.result.includes(reply)), 'no complete assistant result')
        const newId=events.find(e=>e.type==='session_start')?.sessionId
        assert.ok(newId)
        if (turn) assert.equal(newId,sessionId)
        sessionId=newId
      }
    }
  }
  const completed = calls.filter(c=>c.stream===true).length
  assert.equal(completed,process.argv[2] ? process.argv[2]==='deepseek-harness' ? 6 : 2 : 10)
  assert.ok(calls.every(c=>c.authorized && c.model===model))
  console.log('Verified', completed, 'streaming turns with matching model, credential and session')
  assert.ok(!existsSync(join(temp,'codex/config.toml')))
  assert.ok(!readdirSync(temp).some(n=>n.startsWith('agentos-dsh-')))
  assert.ok(!readFileSync(join(temp,'claude-agent-settings.json'),'utf8').includes(secret))
  for (const entry of readdirSync(temp,{recursive:true,withFileTypes:true})) {
    if (entry.isFile()) assert.ok(!readFileSync(join(entry.parentPath,entry.name)).includes(secret), 'credential leaked to a tool file')
  }
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(temp,{recursive:true,force:true})
}
