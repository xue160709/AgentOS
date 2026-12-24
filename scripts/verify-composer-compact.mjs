// Opt-in integration probe. Only synthetic text in a fresh directory, never load
// a user's workspace, previous sessions, skills, tools or system instructions.
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const ids = ['claude-code','codex','antigravity','deepseek-harness']
const selected = process.argv.slice(3)
if (process.argv[2] !== '--live' || !selected.length || selected.some(id => !ids.includes(id))) {
  throw new Error('Usage: node scripts/verify-composer-compact.mjs --live ' + ids.join(' '))
}
const modules = ['electron/agent-runner','electron/agent-backends/registry','src/project-chat-reducer',
  'src/chat-handoff', ...ids.map(id => 'electron/agent-backends/' + id + '/adapter')]
const {outputFiles} = await build({
  stdin:{ contents:modules.map(file => 'export * from "./' + file + '"').join('\n'),resolveDir:process.cwd() },
  bundle:true,platform:'node',format:'cjs',write:false,packages:'external',
  plugins:[{name:'empty-project',setup(b){
    b.onLoad({filter:/\/agent-context\.ts$/},()=>({contents:`
      export const discoverAgentContext = async () => ({ok:true,skills:[],agents:[],instructionFiles:[]})
      export const buildRuntimeContext = async () => ({catalog:await discoverAgentContext(),agents:{},appendSystemPrompt:''})
      export const resolvePromptWithContext = async text => text
    `}))
  }}],
})
const mod={exports:{}}
Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
const api=mod.exports
const adapters=[api.ClaudeCodeBackendAdapter,api.CodexBackendAdapter,api.AntigravityBackendAdapter,api.DeepSeekHarnessBackendAdapter]
// 仅验证脚本可显式复用本机 Claude CLI 的既有端点和认证组合。绝不持久化或改写设置。
function claudeConfig() {
  const native={configSource:'settings',native:true,model:'',apiKey:'',baseUrl:'',authToken:'',supportsImages:true}
  if (process.env.CHAT_TEST_CLAUDE_SETTINGS !== '1') return native
  const {env}=JSON.parse(readFileSync(join(homedir(),'.claude','settings.json'),'utf8'))
  if (!env?.ANTHROPIC_BASE_URL?.startsWith('https://') || !env.ANTHROPIC_AUTH_TOKEN) throw new Error('Claude CLI configuration unavailable')
  return {...native,native:false,baseUrl:env.ANTHROPIC_BASE_URL,authToken:env.ANTHROPIC_AUTH_TOKEN,model:env.ANTHROPIC_MODEL}
}
async function run(id) {
  const cwd = mkdtempSync(join(tmpdir(),'agentos-compact-'))
  const threadId=randomUUID()
  const secret='LAB-'+randomUUID().slice(0,8).toUpperCase()
  const config={enabled:true,models:[],defaultModel:id==='deepseek-harness'?'deepseek-flash':id==='antigravity'?'gemini-4-neon-low':id==='codex'?'gpt-5.6-luna':'sonnet',profile:'sdk'}
  const adapter = new adapters[ids.indexOf(id)](id==='claude-code'?{
    appRoot:process.cwd(),resolveTool:()=>config,resolveConfig:claudeConfig,
    resolveAgentModeSettings:async()=>undefined,resolveWebSearchSettings:async()=>undefined,
  }:()=>config)
  const registry=new api.AgentBackendRegistry()
  registry.register(adapter)
  let state={items:[],model:id}, finish, tools=0
  const runner=new api.AgentRunner({
    registry,cwd,resolveUiLocale:()=> 'zh',
    resolveAgentModeSettings:async()=>({enabled:false,user:'',identity:'',mcpServers:[],todoEnabled:false}),
    eventSink:{publish(event){
      if (event.type==='tool_start'||event.type==='permission_request') void runner.cancel(event.requestId)
      if (event.type==='tool_start') tools++
      state=api.foldChatRunEvent(state,event)
      if (['result','cancelled','error'].includes(event.type)) finish(event)
    }},
  })
  async function turn(text,step) {
    const history=api.buildHandoffContext(state.items)
    state.items.push({type:'message',role:'user',id:randomUUID(),content:text,status:'done'})
    const done=new Promise(resolve=>{finish=resolve})
    const {requestId}=runner.submit({threadId,cwd,text,permissionMode:'plan',
      modelPick:{backendId:id,providerId:id,anthropicModel:config.defaultModel || 'default'},
      sessionId:state.sessionId,sessionBackendId:state.sessionBackendId,
      ...(state.sessionId?{retryHandoffContext:history}:{handoffContext:history})})
    const timer=setTimeout(()=>void runner.cancel(requestId),120000)
    const event=await done
    clearTimeout(timer)
    if (event.type!=='result') throw new Error(step+': '+(event.code||event.type)+' '+(event.message||'').replace(/https?:\S+|[a-zA-Z0-9_-]{25,}/g,'…').slice(0,120))
    console.log(id,step,'done')
    return event
  }
  try {
    await turn('Synthetic memory check. Do not use tools. The project identifier is '+secret+'. Keep this exact ID in every summary. Reply with this ID only.','seed')
    const before=state.sessionId
    if (!before) throw new Error('missing initial session')
    await turn('/compact Keep the exact project identifier, including its prefix and digits.','compact')
    const marker=state.items.findLast(item=>item.type==='context_compaction'&&item.status==='done')
    if (!marker) throw new Error('missing compaction boundary')
    const native=adapter.capabilities.nativeCompact
    if (!native && (state.sessionId || !marker.summary?.includes(secret))) throw new Error('summary or binding invalid')
    const last=await turn('Without tools, repeat the exact project identifier from earlier. Only the ID.','continue')
    if (!last.result.includes(secret) || tools || !state.sessionId || (!native && state.sessionId===before)) throw new Error('continuation check failed')
    console.log(id,'PASS',native?'native':'summary','tools',tools)
  } finally { await runner.dispose() }
}
for (const id of selected) {
  try { await run(id) } catch (error) {console.error(id,'FAIL',error.message.slice(0,180)); process.exitCode=1}
}
