// Explicit live opt-in. Each selected CLI runs a small read-only task in its own temporary folder.
// Local snapshots are written with mode 0600 for the offline Electron verifier, outside the repository.
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const supported = ['claude-code','codex','deepseek-harness','antigravity']
const selected = process.argv.slice(3)
if (process.argv[2] !== '--live' || !selected.length || selected.some(id => !supported.includes(id))) {
  throw new Error('Explicit opt-in required: node scripts/verify-chat-protocols.mjs --live ' + supported.join(' '))
}
const root = mkdtempSync(join(tmpdir(),'agentos-protocol-'))
console.log('Isolated test directory:',root)
const { outputFiles } = buildSync({stdin:{contents:[
  ...supported.map(id=>"export * from './electron/agent-backends/"+id+"/adapter'"),
  "export * from './electron/claude-agent-runner/event-coalescer'",
  "export * from './src/project-chat-reducer'",
  "export * from './src/chat-workspace-persistence'",
  "export {projectChatTranscriptItem} from './electron/project-chat-broker'",
].join('\n'),resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false,packages:'external'})
const mod = {exports:{}}
Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
const api=mod.exports
const constructors = [api.ClaudeCodeBackendAdapter,api.CodexBackendAdapter,api.DeepSeekHarnessBackendAdapter,api.AntigravityBackendAdapter]
const prompt = 'This is a small read-only task. Only use this working directory. Read parent.txt yourself using Read/read_file or cat parent.txt. Use exactly ONE real native subagent (Agent, spawn_agent, subagent or invoke_subagent) to read child.txt in the same directory using Read/read_file or cat child.txt. Ask it to return only CHILD and the exact code in child.txt. Wait for its reply using the appropriate agent tool. Do not read child.txt yourself. Do not use other files, edits, web, plugins or further delegation. Work out which of the two numbers in parent.txt has more distinct prime factors. Your own final response must contain MAIN, the exact parent code, your numeric answer and whether the child succeeded. Do not repeat the child code.'
// 仅验证脚本可显式复用本机 Claude CLI 的既有端点和认证组合。绝不持久化或改写设置。
function claudeConfig() {
  const native={configSource:'settings',native:true,model:'',apiKey:'',baseUrl:'',authToken:'',supportsImages:true}
  if (process.env.CHAT_TEST_CLAUDE_SETTINGS !== '1') return native
  const {env}=JSON.parse(readFileSync(join(homedir(),'.claude','settings.json'),'utf8'))
  if (!env?.ANTHROPIC_BASE_URL?.startsWith('https://') || !env.ANTHROPIC_AUTH_TOKEN) throw new Error('Claude CLI configuration unavailable')
  return {...native,native:false,baseUrl:env.ANTHROPIC_BASE_URL,authToken:env.ANTHROPIC_AUTH_TOKEN,model:env.ANTHROPIC_MODEL}
}

async function run(id) {
  const cwd=join(root,id)
  mkdirSync(cwd)
  writeFileSync(join(cwd,'parent.txt'),'AQUA-47\nNumbers: 1386 and 2304\n')
  writeFileSync(join(cwd,'child.txt'),'MINT-83\n')
  const config={enabled:true,models:[],defaultModel:id==='deepseek-harness'?'deepseek-flash':id==='codex'?(process.env.CHAT_TEST_CODEX_MODEL || ''):'',profile:'sdk'}
  const adapter = new constructors[supported.indexOf(id)](id==='claude-code'?{
    appRoot:process.cwd(), resolveConfig:claudeConfig,
    resolveAgentModeSettings:async()=>undefined,resolveWebSearchSettings:async()=>undefined,
  }:()=>config)
  const requestId=randomUUID(), assistantMessageId='assistant-'+requestId
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),180000)
  const start=Date.now()
  let state={chatState:{model:id,items:[{type:'message',role:'user',id:'user',content:'读取主文件，委派子代理核对另一份文件。',status:'done'}]},terminalRequestIds:[]}
  const types={},events=[]
  const buffer = new api.ClaudeChatEventCoalescer(event=>{
    types[event.type]=(types[event.type]||0)+1
    if (event.type==='error') console.error(id,event.code,event.message?.slice(0,220))
    const now=Date.now()
    state=api.reduceProjectChatEvent(state,event,{now,assistantMessageId,requestStartedAt:start})
    const items=state.chatState.items
    if (event.type === 'subagent' && !events.length && items.some(x=>x.type==='subagent' && x.status==='running')) events.push(items)
    // 只转发已归一化的展示记录。凭证、底层会话与原始 JSON-RPC 不进入渲染进程。
    if (process.send && !['session_start','agent_activity'].includes(event.type)) {
      process.send({id,items,requestId,terminal:state.terminalRequestIds.includes(requestId)})
    }
  })
  try {
    await adapter.runTurn({cwd,requestId,assistantMessageId,threadId:requestId,prompt,payload:{text:prompt},
      uiLocale:'zh',permissionMode:'default',effectivePermissionMode:'default',attachments:[],agents:{},
      abortSignal:controller.signal,emit:e=>buffer.emit(e),
      checkRuntimeMutation:async()=>({allowed:true}),
      requestPermission: async req=>{
        const cmd=req.input?.command ?? req.input?.CommandLine ?? ''
        const file=req.input?.file_path ?? req.input?.Path ?? ''
        const allow=['Agent','Task','subagent','invoke_subagent','wait_agent'].includes(req.toolName) ||
          (['Read','read','read_file'].includes(req.toolName) && ['child.txt','parent.txt'].some(f=>resolve(cwd,file)===join(cwd,f))) ||
          (['Bash','bash','command_execution','run_command'].includes(req.toolName) && /^(?:\/bin\/zsh -lc ')?cat (?:parent|child)\.txt'?$/.test(cmd))
        return {behavior:allow?'allow':'deny'}
      },
      requestUserQuestion:async()=>({behavior:'deny'}),notifyBeforeTool(){},notifyAfterTool(){},
    })
  } finally { clearTimeout(timer); buffer.flushAll() }
  const {chatState}=state
  const restored=api.readChatThreadRollout(api.serializeChatThreadRollout({id:'test',createdAt:start,updatedAt:Date.now(),chatState},{}),chatState)
  const project=restored.items.map(item=>api.projectChatTranscriptItem(item,id))
  const stats = items=>{
    const children=items.filter(x=>x.type==='subagent')
    const thoughts=items.filter(x=>x.type==='thinking')
    const answer=items.find(x=>x.type==='message'&&x.role==='assistant')
    return {
      thoughts:thoughts.length, visible:thoughts.filter(x=>x.content.trim()).length,summary:thoughts.filter(x=>x.summary).length,
      read:items.some(x=>x.type==='tool'&&x.status==='done'&&x.output?.includes('AQUA-47')),
      children:children.length, childDone:children.some(x=>x.status==='done'),
      childReply:children.some(x=>[x.result,...x.steps.filter(s=>s.type==='commentary').map(s=>s.content)].some(t=>t?.includes('MINT-83'))),
      childTool:children.some(x=>x.steps.some(s=>s.type==='tool'&&s.output?.includes('MINT-83'))),
      main:answer?.status==='done'&&answer.content.includes('AQUA-47')&&!answer.content.includes('MINT-83'),
    }
  }
  const result=stats(chatState.items)
  const roundTrip=[restored.items,project].every(items=>JSON.stringify(stats(items))===JSON.stringify(result))
  const report={id,model:id==='claude-code'?(claudeConfig().model || 'native'):config.defaultModel || 'native',elapsedMs:Date.now()-start,types,...result,roundTrip}
  console.log(JSON.stringify(report))
  writeFileSync(join(root,id+'.json'),JSON.stringify({report,items:chatState.items,restored:restored.items,project,live:events[0]}),{mode:0o600})
  if (!result.thoughts || !result.read || !result.childReply || !result.childDone || !result.childTool || !result.main || !roundTrip) process.exitCode=1
}
await Promise.all(selected.map(run))
