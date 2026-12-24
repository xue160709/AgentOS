const {createRequire}=require('node:module')
const req=createRequire(process.cwd()+'/package.json')
const {buildSync}=req('esbuild')
const mod={exports:{}}
const compiled=buildSync({stdin:{resolveDir:process.cwd(),contents:"export * from './electron/claude-agent-runner/mcp-probe'; export * from './src/mcp-connections'"},bundle:true,format:'cjs',platform:'node',packages:'external',write:false})
Function('module','exports','require',compiled.outputFiles[0].text)(mod,mod.exports,req)
const {MCP_PRESETS,newMcpServer,mcpConnectionFor}=mod.exports
const hostFetch=globalThis.fetch
const results=[]
async function check(){
 for(const preset of MCP_PRESETS.filter(s=>s.auth)){
  const row={name:preset.title,response:[]}
  let c
  globalThis.fetch=async(address,opts)=>{
    if(String(address)!==preset.url || new Headers(opts?.headers).has('authorization'))throw Error('Expected public endpoint without authentication only')
    const response=await hostFetch(address,opts)
    row.response.push(response.status)
    return response
  }
  try{
    c=mcpConnectionFor(newMcpServer('/fixture',preset.key,preset.url),{env:{},timeoutMs:12000,onChallenge:ch=>{row.metadata=!!ch.resourceMetadataUrl;row.scopes=!!ch.scope}})
    await c.connect()
    row.result='connected'
  }catch(e){row.result=e.issue??'unknown'}
  finally{await c?.close();globalThis.fetch=hostFetch}
  results.push(row)
 }
 console.log(JSON.stringify(results,null,2))
 if(!results.every(row=>row.result==='auth'))process.exitCode=1
}
check()
