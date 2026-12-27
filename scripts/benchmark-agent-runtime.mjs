// Offline microbenchmarks, always with synthetic workspaces. Optionally point to a trusted source checkout.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2] ?? '.')
const require = createRequire(import.meta.url)
const temp = mkdtempSync(join(tmpdir(), 'agentos-bench-'))
let reads = 0
function load(name) {
  const mod = { exports:{} }
  const js = buildSync({entryPoints:[join(root, name + '.ts')], bundle:true, platform:'node',
    format:'cjs', packages:'external', write:false}).outputFiles[0].text
  const local = name === 'electron/bot-profile-store'
    ? id => {
        const value = require(id)
        if (id !== 'node:fs') return value
        return { ...value, readFileSync(...args) { reads++; return value.readFileSync(...args) } }
      } : require
  Function('module','exports','require',js)(mod, mod.exports, local)
  return mod.exports
}
function timed(run) {
  const times = []
  for (let i=0; i<6; i++) {
    const start = performance.now()
    run()
    if (i) times.push(Math.round((performance.now() - start)*100)/100)
  }
  return {ms:times, median:times.slice().sort((a,b) => a-b)[2]}
}

function splitLines() {
  const reader = existsSync(join(root, 'electron/agent-backends/cli-process.ts'))
    ? load('electron/agent-backends/cli-process').CliLines
    : undefined
  const legacy = !reader && load('electron/agent-backends/stdio-jsonrpc').StdioJsonRpcClient
  const size = 8*1024*1024
  const line = JSON.stringify({text:'x'.repeat(size)})+'\n'
  return timed(() => {
    let count = 0
    const consume = frame => { count++; assert.equal(JSON.parse(frame).text.length, size) }
    const stream = reader ? new reader(consume) :
      Object.assign(Object.create(legacy.prototype), {stdoutBuffer:'', handleStdoutLine:consume})
    const feed = reader ? stream.push.bind(stream) : stream.handleStdoutChunk.bind(stream)
    for (let i=0; i<line.length; i+=8192) feed(line.slice(i, i+8192))
    assert.equal(count, 1)
  })
}

function profiles() {
  const { BotProfileStore } = load('electron/bot-profile-store')
  const store = new BotProfileStore(temp)
  const ids = Array.from({length:3}, (_, i) => {
    const draft = {name:'Bot '+i,role:'review',instructions:'review only'}
    const id = store.handle({kind:'save',draft},{projects:[],threads:[]}).savedId
    const memories = Array.from({length:100}, () => ({id:randomUUID(),updatedAt:1,text:'x'.repeat(1800)}))
    writeFileSync(join(temp,'bots',id,'agent.json'),JSON.stringify({version:1,profile:{id,...draft,revision:2},memories}))
    return id
  })
  const result = timed(() => {
    reads = 0
    for (let i=0; i<19; i++) for (const id of ids) assert.equal(store.get(id).revision,2)
  })
  return {...result, fileReadsPerWarmBatch:reads}
}

let serial = 0
const runner = { submit:() => ({requestId:'r'+(++serial)}), cancel:async()=>{}, resetThread:async()=>{} }
async function history() {
  const { ProjectChatBroker } = load('electron/project-chat-broker')
  const { projectSnapshotForRecipient } = load('electron/project-chat-ipc')
  let state = {workspaceRevision:1, projects:[{id:'p',name:'P',path:temp}],threads:[
    {id:'t',projectId:'p',title:'T',creationSource:{kind:'user'},chatState:{model:'M',items:[]}},
  ]}
  const store = {read:()=>state,current:()=>state,save:async next => (state=next)}
  let event
  const broker = new ProjectChatBroker({store,runner,broadcast:e=>{event=e}})
  for (let i=0;i<100;i++) {
    const {value:{requestId}} = await broker.submitRun({projectId:'p',threadId:'t',text:'Question'})
    broker.publish({type:'result',requestId,result:'x'.repeat(10000)+i,sessionId:'s'})
    await broker.idle()
  }
  const snapshot = projectSnapshotForRecipient(event.snapshot,9)
  assert.equal(snapshot.threads[0].chatState.items.length, 200)
  const size = value => Buffer.byteLength(JSON.stringify(value))
  return {bytes:size(snapshot),runBytes:size(snapshot.runs),messages:200}
}

async function runtime() {
  const { RuntimeDevelopmentThreadStore } = load('electron/runtime-development-thread-store')
  const { RuntimeChatBroker } = load('electron/runtime-chat-broker')
  const { ChatBrokerCore } = load('electron/chat-broker-core')
  const dir = mkdtempSync(join(temp,'runtime-'))
  const store = new RuntimeDevelopmentThreadStore(dir)
  const scope = {runtimeScopeId:'project:p',runtimeOwner:{kind:'project',projectId:'p'},
    cwd:dir,runtimeRoot:join(dir,'.agentos'),routeGeneration:1,developmentGeneration:1}
  const owner = {...scope,ownerWebContentsId:1}
  let counts = {}
  for (const method of ['read','save','selectJson']) {
    const original = store[method].bind(store)
    store[method] = (...args) => { counts[method]++; return original(...args) }
  }
  const core = new ChatBrokerCore({runner})
  const broker = new RuntimeChatBroker({store, runner, core,resolveScope:()=>scope,broadcast:()=>{counts.events++}})
  const {value:{threadId}} = await broker.createThread(owner,{title:'Runtime'})
  const {value:{requestId}} = await broker.submitRun(owner,{threadId,text:'Question'})
  counts = {read:0,save:0,selectJson:0,events:0}
  const start = performance.now()
  for (let i=0;i<10;i++) core.publish({type:'assistant_delta',requestId,messageId:'assistant-'+requestId,text:String(i)})
  await core.idle()
  const mid = {...counts,ms:Math.round((performance.now()-start)*100)/100}
  const answer = '0123456789'
  const latest = value => value.runtimeDevelopmentThreads[0].chatState.items.at(-1)
  assert.equal(latest(store.current()).content,answer)
  core.publish({type:'result',requestId,result:answer,sessionId:'s'})
  await core.idle()
  const total = {...counts,ms:Math.round((performance.now()-start)*100)/100}
  const final = latest(new RuntimeDevelopmentThreadStore(dir).read())
  assert.equal(final.content,answer)
  assert.equal(final.status,'done')
  return {mid,total}
}

try {
  console.log(JSON.stringify({node:process.version,splitLines:splitLines(),profiles:profiles(),history:await history(),
    runtime:[await runtime(),await runtime(),await runtime()]},null,2))
} finally {
  rmSync(temp,{recursive:true,force:true})
}
