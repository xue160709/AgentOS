import assert from 'node:assert/strict'
import { exec } from 'node:child_process'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'
import test from 'node:test'
import { buildSync } from 'esbuild'

const mod = { exports:{} }
const bundle = buildSync({entryPoints:['electron/project-awareness.ts'],platform:'node',bundle:true,format:'cjs',write:false})
Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
const { projectAwareness } = mod.exports
const row = (id,patch={}) => ({
  id, projectId:'b', title:'简报'+id, creationSource:{kind:'user'},
  chatState:{items:[{type:'message',role:'assistant',status:'done',id:'m',content:'今天的关键证据'},
    {type:'tool',content:'隐藏工具'}, {type:'message',status:'streaming',content:'未完成'}]},...patch,
})
async function setup(t) {
  const controller = new AbortController()
  const state = {projects:[{id:'a',name:'写作',path:'/secret/a'},{id:'b',name:'日报',path:'/secret/b'},
    {id:'bot-home:1',name:'私人助手'}],threads:[
      row('s',{projectId:'a'}),row('t'),row('other'),row('mute'),row('child',{creationSource:{kind:'user',parentThreadId:'t'}}),row('bot',{bot:{}}),
      row('old',{archivedAt:1}),row('task',{purpose:'task-run'}),row('web',{creationSource:{kind:'website'}}),
      row('group',{chatState:{items:[{type:'message',group:{}}]}})]}
  const calls=[], approvals=[], discussions=[]
  const host = {
    workspace:()=>state, isolated:async id=>id==='mute',
    confirm:async (...args)=>{approvals.push(args);return true},
    collaborate:async c=>{
      calls.push(c)
      if(c.kind==='start') discussions.push({id:c.id,state:'running',lines:[]})
      return {discussions}
    },
  }
  const turn = await projectAwareness({projectId:'a',thread:'s',signal:controller.signal},host)
  t.after(turn.close)
  const prefix = turn.context.split('\n').find(line=>line.includes('lookup.cjs'))
  assert.ok(prefix)
  const run = async obj=>JSON.parse((await promisify(exec)(prefix+" '"+JSON.stringify(obj).replaceAll("'","'\\''")+"'",
    {timeout:6000,...(process.platform==='win32'?{shell:'powershell.exe'}:{})})).stdout)
  return {turn,state,run,controller,host,calls,approvals,discussions}
}
const find = {op:'threads',project:'b',query:'证据'}
const ask = {op:'contact',targets:[{project:'b',thread:'t'}],mode:'ask',text:'请核实'}
test('live catalog, isolated text search, scoped excerpts, cancellation', async t=>{
  const {turn,state,run,controller,approvals}=await setup(t)
  assert.match(turn.context,/日报/)
  assert.doesNotMatch(turn.context,/secret|简报|关键证据|私人助手/)
  state.projects[1].name='新闻'
  state.projects.push({id:'c',name:'机会'})
  assert.deepEqual((await run({op:'projects'})).map(p=>p.name),['写作','新闻','机会'])
  state.projects.pop()
  assert.equal((await run({op:'projects'})).length,2)
  const result=await run(find)
  assert.deepEqual(result.items.map(i=>i.thread),['t','other'])
  assert.equal(result.items[0].message,'m')
  assert.equal((await run({...find,op:'messages',thread:'t',query:undefined})).items.length,1)
  assert.equal(approvals.length,1)
  await assert.rejects(run({...find,path:'/tmp'}))
  controller.abort()
  await assert.rejects(run(find))
})
test('denial, stale targets and unissued receipts cannot dispatch',async t=>{
  const {run,state,host,calls}=await setup(t)
  await assert.rejects(run(ask))
  await assert.rejects(run({op:'status',id:'unknown'}))
  await run(find)
  host.confirm=async()=>false
  assert.deepEqual(await run(ask),{denied:true})
  host.confirm=async()=>{state.threads[1].archivedAt=1;return true}
  await assert.rejects(run(ask))
  state.projects[1].name='改名'
  host.confirm=async()=>false
  assert.deepEqual(await run(find),{denied:true})
  assert.equal(calls.length,0)
})
test('authorized contact binds the source and returns only this turn’s results',async t=>{
  const {run,calls,discussions,approvals}=await setup(t)
  await run(find)
  const receipt=await run(ask)
  assert.equal(receipt.state,'running')
  assert.equal(calls[0].threadId,'s')
  assert.deepEqual(calls[0].targets,[{projectId:'b',threadId:'t'}])
  assert.match(approvals[1][1],/请核实/)
  discussions[0].state='done'
  discussions[0].lines.push({kind:'answer',from:'t',text:'已确认'})
  assert.equal((await run({op:'status',id:receipt.id})).lines[0].text,'已确认')
  await run({...ask,mode:'mail'})
  await run({...ask,mode:'team',targets:[...ask.targets,{project:'b',thread:'other'}]})
  assert.deepEqual(calls.filter(c=>c.kind==='start').map(c=>c.mode),['ask','mail','team'])
})
test('queued collaboration rechecks the target before writing',async t=>{
  const {run,host,state,calls}=await setup(t)
  await run(find)
  host.collaborate=async (command,guard)=>{
    state.projects[1].path='/replacement'
    await guard()
    calls.push(command)
  }
  await assert.rejects(run(ask))
  assert.equal(calls.length,0)
})
