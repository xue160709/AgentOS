import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const mod = { exports: {} }
const js = buildSync({ stdin: { resolveDir: process.cwd(), contents: [
  'agent-home','agent-home-paths','home-skills','group-homes','bot-chat','chat-workspace-store','runtime-development-thread-store','bot-profile-store',
].map(file => 'export * from "./electron/'+file+'"').join('\n') },
  bundle:true, packages:'external', write:false, platform:'node',format:'cjs' }).outputFiles[0].text
Function('module','exports','require',js)(mod,mod.exports,createRequire(import.meta.url))
const { prepareAgentHome, resolveAgentHome, chatIdentity, startupHome, installHomeSkills, GroupHomes, BotProfileStore, ChatWorkspaceStore, RuntimeDevelopmentThreadStore } = mod.exports
const json = file => JSON.parse(readFileSync(file,'utf8'))
const write = (file,value) => writeFileSync(file,JSON.stringify(value))
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(),"agent's home-"))
  t.after(()=>rmSync(base,{force:true,recursive:true}))
  const user = join(base,'profile'), root = join(base,'.agentos')
  const id = randomUUID(), old = join(user,'bot-workspaces',id)
  for (const dir of [old,join(user,'bots',id),join(user,'library'),join(user,'composer-drafts'),join(root,'memory')]) mkdirSync(dir,{recursive:true})
  write(join(root,'memory','keep.json'),{v:1})
  write(join(user,'bots',id,'agent.json'),{version:1,profile:{id,name:'Ada',role:'editor',instructions:'edit',revision:4}, memories:[{id:randomUUID(),text:'hi',updatedAt:6}]})
  write(join(old,'notes.json'),{test:true})
  write(join(user,'composer-drafts','one.json'),{text:old,references:[{path:join(old,'notes.json')}]})
  write(join(user,'library','catalog.json'),{version:1,enabled:true,groups:[],sources:[]})
  write(join(user,'thread-collaboration-v1.json'),{commands:{a:'b'},discussions:[]})
  write(join(user,'claude-agent-settings.json'),{secret:'excluded'})
  const projectId = 'bot-home:'+id
  const state = {workspaceRevision:45,activeProjectId:projectId, activeThreadId:'t',
    projects:[{id:projectId,name:'Ada',path:old,createdAt:1,updatedAt:2}],
    threads:[{id:'t',projectId,title:'T',createdAt:1,updatedAt:2,bot:{active:{id,name:'Ada'},participants:[{id,name:'Ada'}]},
      chatState:{cwd:old,model:'demo',items:[{id:'a',type:'message',role:'user',content:old,status:'done'}]}}]}
  return {user,root,id,old,state}
}
test('home: one migration, validate original and restored Bot, drafts, private messages, backup and repeated startup',async t=>{
  const {user,root,id,old,state}=fixture(t)
  await new ChatWorkspaceStore(user).save(state)
  const original=readFileSync(join(user,'chat-workspace.json'),'utf8')
  const p=prepareAgentHome(root,user)
  assert.equal(readFileSync(join(user,'chat-workspace.json'),'utf8'),original)
  assert.equal(json(join(root,'memory','keep.json')).v,1)
  assert.equal(existsSync(join(root,'claude-agent-settings.json')),false)
  assert.equal(existsSync(join(root,'backups',p.backup,'chat-workspace.json')),true)
  renameSync(user,user+'-offline')
  const store=new BotProfileStore(root), cwd=join(root,'bots',id,'workspace')
  assert.equal(store.workspacePath(id),cwd)
  assert.equal(store.get(id).revision,4)
  assert.equal(json(join(cwd,'notes.json')).test,true)
  const read=()=>new ChatWorkspaceStore(p.sessions).read()
  assert.equal(read().projects[0].path,cwd)
  assert.equal(read().threads[0].chatState.items[0].content,old)
  assert.equal(read().threads[0].chatState.cwd,cwd)
  assert.match(store.context(id,read().projects[0]).memory,/hi/)
  assert.equal(json(join(p.sessions,'composer-drafts','one.json')).references[0].path,join(cwd,'notes.json'))
  assert.equal(json(join(p.sessions,'thread-collaboration-v1.json')).commands.a,'b')
  assert.equal(json(join(root,'library','catalog.json')).enabled,true)
  assert.equal(new RuntimeDevelopmentThreadStore(p.sessions).read().runtimeDevelopmentThreads.length,0)
  if(existsSync(join(p.sessions,'chat-workspace.sqlite'))){
    const rollout=execFileSync('sqlite3',[join(p.sessions,'chat-workspace.sqlite'),'select rollout_path from threads'],{encoding:'utf8'}).trim()
    assert.ok(rollout.startsWith(join(p.sessions,'chat-sessions')))
    rmSync(join(p.sessions,'chat-workspace.json'))
    assert.equal(read().threads[0].chatState.items[0].content,old)
    assert.equal(read().threads[0].chatState.cwd,cwd)
  }
  renameSync(user+'-offline',user)
  rmSync(p.sessions,{recursive:true})
  assert.equal(prepareAgentHome(root,user).backup,p.backup)
  assert.equal(read(),null)
  assert.equal(readdirSync(join(root,'backups')).length,1)
})
test('home: reject relative paths, symlinks, conflicts and unreadable sources without replacing existing files',t=>{
  const {user,root}=fixture(t)
  assert.throws(()=>resolveAgentHome('/somewhere','./shared'))
  assert.equal(resolveAgentHome(root,''),join(root,'.agentos'))
  assert.equal(resolveAgentHome('/somewhere',root),root)
  const file=join(user,'chat-workspace.json')
  writeFileSync(file,'corrupt')
  assert.throws(()=>prepareAgentHome(root,user))
  assert.equal(existsSync(join(root,'sessions')),false)
  rmSync(file)
  symlinkSync(join(user,'claude-agent-settings.json'),file)
  assert.throws(()=>prepareAgentHome(root,user))
  rmSync(file)
  mkdirSync(join(root,'bots'))
  write(join(root,'bots','keep'),1)
  assert.throws(()=>prepareAgentHome(root,user))
  assert.equal(json(join(root,'bots','keep')),1)
})

test('home: a damaged draft is preserved without blocking history and an overlapping target is never created',async t=>{
  const {user,root,state}=fixture(t)
  const invalid=join(user,'nested','.agentos')
  assert.throws(()=>prepareAgentHome(invalid,user),/overlapping-home/)
  assert.equal(existsSync(invalid),false)
  await new ChatWorkspaceStore(user).save(state)
  writeFileSync(join(user,'composer-drafts','failed.json'),'{')
  const {sessions}=prepareAgentHome(root,user)
  assert.equal(readFileSync(join(sessions,'composer-drafts','failed.json'),'utf8'),'{')
  assert.equal(new ChatWorkspaceStore(sessions).read().threads[0].id,'t')
})

test('home: interrupted promotion resumes one batch even after legacy data changes',async t=>{
  const {user,root,id,state}=fixture(t)
  await new ChatWorkspaceStore(user).save(state)
  const p=prepareAgentHome(root,user)
  const stage=join(root,'.'+p.backup)
  mkdirSync(stage)
  for(const bucket of ['bots','sessions','library']) renameSync(join(root,bucket),join(stage,bucket))
  renameSync(join(root,'.home-v1.json'),join(root,'.home-import.json'))
  write(join(user,'chat-workspace.json'),{projects:[],threads:[]})
  const resumed=prepareAgentHome(root,user)
  assert.equal(resumed.backup,p.backup)
  assert.ok(!existsSync(stage))
  assert.equal(new BotProfileStore(root).get(id).revision,4)
  assert.equal(new ChatWorkspaceStore(resumed.sessions).read().threads[0].id,'t')
  assert.equal(prepareAgentHome(root,user).backup,p.backup)
  assert.deepEqual(readdirSync(p.backups),[p.backup])
})

test('home: isolated profile, explicit empty root, and moving both runtime and chat history together',async t=>{
  const {user,root,id,state,old}=fixture(t)
  const normal=join(root,'appData'), home=join(root,'home')
  assert.equal(startupHome(home,join(normal,'AgentOS'),normal,'').root,join(home,'.agentos'))
  assert.equal(startupHome(home,user,normal,'').root,user+'.agentos')
  const alt=root+'-custom'
  assert.deepEqual(startupHome(home,user,normal,alt),{root:alt,importLegacy:false,isolateCache:true})
  const empty=prepareAgentHome(alt,user,false)
  assert.equal(new ChatWorkspaceStore(empty.sessions).read(),null)
  assert.deepEqual(new BotProfileStore(alt).list(),[])
  await new ChatWorkspaceStore(user).save(state)
  const runtime={id:'r',purpose:'runtime-development',runtimeScopeId:'project:p',runtimeOwner:{kind:'project',projectId:'p'},
    title:'App',createdAt:100,updatedAt:101,creationSource:{kind:'user'},
    chatState:{model:'test',cwd:'/external/project',items:[{type:'message',role:'assistant',id:'hello',status:'done',content:'world'}]}}
  await new RuntimeDevelopmentThreadStore(user).save({runtimeDevelopmentThreads:[runtime]})
  const first=prepareAgentHome(root,user)
  const moved=root+'-moved'
  renameSync(root,moved)
  renameSync(user,user+'-offline')
  const p=prepareAgentHome(moved,user,false)
  assert.equal(first.backup,p.backup)
  const file=join(p.sessions,'chat-workspace.sqlite')
  if(existsSync(file)){
    rmSync(join(p.sessions,'chat-workspace.json'))
    rmSync(join(p.sessions,'runtime-development-workspace.json'))
    const rows=execFileSync('sqlite3',[file,'SELECT rollout_path FROM threads UNION ALL SELECT rollout_path FROM runtime_development_threads'],{encoding:'utf8'}).trim().split('\n')
    assert.equal(rows.length,2)
    assert.ok(rows.every(file=>file.startsWith(p.sessions+'/')&&existsSync(file)))
    // An interruption after the SQLite transaction but before updating the manifest.
    write(join(moved,'.home-v1.json'),{...json(join(moved,'.home-v1.json')),root})
    prepareAgentHome(moved,user,false)
  }
  const restored=new ChatWorkspaceStore(p.sessions).read()
  assert.equal(restored.projects[0].path,join(moved,'bots',id,'workspace'))
  assert.equal(restored.threads[0].chatState.items[0].content,old)
  const [rt]=new RuntimeDevelopmentThreadStore(p.sessions).read().runtimeDevelopmentThreads
  assert.equal(rt.id,'r')
  assert.equal(rt.chatState.cwd,'/external/project')
  assert.equal(rt.chatState.items[0].content,'world')
})

test('home: old profile damage is local, valid profiles recover an interrupted save and keep user skills',t=>{
  const {user,root,id}=fixture(t)
  const bad=randomUUID()
  mkdirSync(join(user,'bots',bad))
  writeFileSync(join(user,'bots',bad,'agent.json'),'incomplete')
  const p=prepareAgentHome(root,user)
  const bots=new BotProfileStore(root)
  assert.deepEqual(bots.list().map(b=>b.id),[id])
  assert.equal(readFileSync(join(root,'bots',bad,'agent.json'),'utf8'),'incomplete')
  const pending=json(join(p.backups,p.backup,'bots',id,'agent.json'))
  pending.profile.instructions='saved before interruption'
  pending.profile.revision++
  const dir=join(root,'bots',id)
  write(join(dir,'.pending.json'),pending)
  assert.equal(bots.get(id).revision,5)
  assert.equal(readFileSync(join(dir,'AGENTS.md'),'utf8'),pending.profile.instructions)
  assert.ok(!existsSync(join(dir,'.pending.json')))
  const resource=join(root,'resource')
  mkdirSync(resource)
  const install={skill:resource,cli:'/fake/memory',home:root,bank:join(root,'memory')}
  writeFileSync(join(resource,'SKILL.md'),'first')
  installHomeSkills(root,root,install)
  const skill=join(root,'skills','agentos-memory','SKILL.md')
  assert.equal(readFileSync(skill,'utf8'),'first')
  writeFileSync(join(resource,'SKILL.md'),'second')
  installHomeSkills(root,root,install)
  assert.equal(readFileSync(skill,'utf8'),'second')
  writeFileSync(skill,'customized')
  writeFileSync(join(resource,'SKILL.md'),'third')
  installHomeSkills(root,root,install)
  assert.equal(readFileSync(skill,'utf8'),'customized')
  assert.ok(existsSync(join(root,'skills','bot-draft','SKILL.md')))
})

test('home: group projections use only public summaries and clear leaves workspace files intact',t=>{
  const {root,user,state,id}=fixture(t)
  prepareAgentHome(root,user)
  const groups=new GroupHomes(root),key=randomUUID()
  const projectId='group-home:'+key
  const cwd=groups.workspace(projectId)
  assert.equal(groups.matches({id:projectId,path:cwd}),true)
  assert.equal(groups.matches({id:projectId,path:root}),false)
  assert.throws(()=>groups.workspace('group-home:../bots'))
  const host={backendId:'codex',providerId:'codex',anthropicModel:'sample'}
  const bot={id,name:'Ada'}
  const guest={...host,bot}
  const entry=(kind,content,extra={})=>({type:'message',id:randomUUID(),status:'done',content,role:'assistant',
    group:{round:'r',kind,host,members:[guest],through:0,...(kind==='request'?{}:{speaker:host}),...extra}})
  const row=state.threads[0]
  row.projectId=projectId
  row.chatState.items.push(entry('summary','obsolete'),entry('request','next',{reopenAfter:'marker'}),
    entry('answer','guest only',{speaker:guest}),entry('summary','public',{outcome:'done'}))
  groups.sync(state)
  const folder=join(root,'groups',key)
  assert.deepEqual(json(join(folder,'memory','shared.json')),[{round:'r',text:'public'}])
  assert.equal(json(join(folder,'group.json')).members[0].bot.id,id)
  writeFileSync(join(cwd,'keep.txt'),'keep')
  groups.clear()
  assert.equal(readFileSync(join(cwd,'keep.txt'),'utf8'),'keep')
  assert.ok(!existsSync(join(folder,'group.json')))
  assert.ok(!existsSync(join(folder,'memory','shared.json')))
  renameSync(cwd,cwd+'-offline')
  symlinkSync(root,cwd,'junction')
  assert.equal(groups.matches({id:projectId,path:cwd}),false)
})

test('home: original Bot session binding remains current, a changed instruction still forces a reset',async t=>{
  const {user,root,id,state,old}=fixture(t)
  const before=new BotProfileStore(user)
  const thread=state.threads[0]
  const pick={backendId:'codex',providerId:'codex',anthropicModel:'demo'}
  thread.chatState.modelPick=pick
  const linked=chatIdentity({get:key=>before.get(key),workspacePath:()=>old,
    context:(id,project)=>before.context(id,project)},state.projects[0],thread,pick,true)
  thread.bot=linked.bot.binding
  thread.chatState.sessionId='existing-session'
  thread.chatState.sessionBackendId='codex'
  await new ChatWorkspaceStore(user).save(state)
  const p=prepareAgentHome(root,user)
  renameSync(user,user+'-offline')
  const after=new BotProfileStore(root)
  const restored=new ChatWorkspaceStore(p.sessions).read()
  const check=()=>chatIdentity(after,restored.projects[0],restored.threads[0],pick,true).bot
  assert.equal(restored.threads[0].chatState.sessionId,'existing-session')
  assert.equal(check().binding.sessionStamp,thread.bot.sessionStamp)
  assert.equal(check().reset,false)
  writeFileSync(join(root,'bots',id,'AGENTS.md'),'updated instructions')
  assert.equal(check().reset,true)
})
