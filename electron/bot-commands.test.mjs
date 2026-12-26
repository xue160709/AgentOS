import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

function load(file) {
  const mod = { exports: {} }
  const js = buildSync({entryPoints: [file], bundle: true, platform: 'node', packages: 'external', write: false, format: 'cjs'}).outputFiles[0].text
  Function('require', 'module', 'exports', js)(createRequire(import.meta.url), mod, mod.exports)
  return mod.exports
}
const { dispatchBotCommand } = load('./electron/bot-commands.ts')
const pick = {backendId:'codex', providerId:'catalog', anthropicModel:'gpt-example'}
const action = {kind:'bind', projectId:'p', threadId:'t', botId:'b', routeGeneration:5, modelPick:pick}

test('invalid binding, renderer-supplied instructions, paths and secrets never enter the broker', async () => {
  const calls = []
  const store = {list:() => [], handle:() => { throw Error('not expected') }}
  const broker = {bindBot:async input=>calls.push(input),createBotChat:async input=>calls.push(input)}
  const send = raw => dispatchBotCommand(raw,store,broker,null,()=>undefined)
  for(const raw of [null, {}, {...action, botId:'../x'}, {...action, instructions:'forged'}, {...action, routeGeneration:-1},
    {...action, modelPick:{...pick,apiKey:'secret'}}, {kind:'new',title:'t',botId:'b',cwd:'/tmp/other'}]) {
    assert.equal((await send(raw)).ok, false)
  }
  assert.deepEqual(calls,[])
  assert.equal((await send(action)).ok,true)
  assert.deepEqual(calls,[action])
})
test('fixed models must pass actual preflight before save; filesystem failures are redacted', async () => {
  let saves = 0
  const store = {handle:()=>{saves++; throw Object.assign(Error('/private/path'),{code:'EACCES'})}}
  const command = {kind:'save',draft:{modelPick:pick}}
  const blocked = await dispatchBotCommand(command,store,null,null,({modelPick})=>{
    assert.deepEqual(modelPick,pick)
    return 'model unavailable'
  })
  assert.deepEqual(blocked,{ok:false,message:'model unavailable'})
  assert.equal(saves,0)
  const failed = await dispatchBotCommand(command,store,null,null,()=>undefined)
  assert.equal(failed.ok,false)
  assert.doesNotMatch(failed.message,/private/)
})
test('only main document may dispatch Bot IPC, including list and memories', () => {
  const main = readFileSync('electron/main.ts','utf8')
  const handler = main.slice(main.indexOf('ipcMain.handle(BOT_CHANNEL')).split('ipcMain.handle(')[1]
  assert.match(handler,/requireMainDocument\(event\)[\s\S]*dispatchBotCommand\(/)
})

const { privateChats, relatedChats, reusableBlank } = load('./src/components/bots/navigation.ts')
test('a project conversation remains a single related link after switching away, and multiple private drafts stay independent', () => {
  const bot = {id:'b',name:'Bot'}
  const project = {id:'t',projectId:'p',bot:{participants:[bot, bot]}}
  const chat = {id:'private',projectId:'bot-home:b',bot:{active:bot,participants:[bot]}}
  const threads = [project,chat,{...chat,id:'archived',archivedAt:3},{...chat,id:'draft',updatedAt:4},{...chat,id:'other',projectId:'bot-home:c'}]
  assert.deepEqual(relatedChats(threads,'b').map(t=>t.id),['t'])
  assert.deepEqual(privateChats(threads,'b').map(t=>t.id),['draft','private'])
  assert.equal(reusableBlank(threads,'b',id=>id==='draft')?.id,'private')
  assert.equal(reusableBlank(threads,'b',()=>true),undefined)
})

const {internalBotPath, forbiddenBotProject, botSessionOwner, guardLegacyBotAccess} = load('./electron/bot-boundaries.ts')
import { mkdtempSync, mkdirSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('private paths, parent and linked descendants are never project sources, including before creation', t => {
  const dir = mkdtempSync(join(tmpdir(),'bot-fence-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const data = join(dir,'app')
  const privateRoot = join(data,'bot-workspaces')
  mkdirSync(privateRoot,{recursive:true})
  const alias = join(dir,'alias')
  symlinkSync(privateRoot,alias,'dir')
  assert.equal(internalBotPath(data,join(dir,'app-tools')), false)
  assert.equal(internalBotPath(data,join(data,'bots-old')), false)
  for(const bad of [data,join(data,'bots','new'),join(alias,'not-yet','made'),privateRoot]){
    assert.ok(forbiddenBotProject(data,{type:'project.create',path:bad}))
    assert.ok(forbiddenBotProject(data,{type:'project.configure',paths:[dir,bad]}))
    assert.throws(()=>guardLegacyBotAccess(data,null,{cwd:bad}))
  }
  assert.ok(forbiddenBotProject(data,{type:'project.remove',projectId:'bot-home:b'}))
})
test('legacy submit, status and rewind cannot reuse an active or restored Bot session from another thread',()=>{
  const state={threads:[
    {id:'b',projectId:'project',bot:{active:{id:'bot'},sessionStamp:'stamp'},chatState:{sessionId:'private'}},
    {id:'t',projectId:'project',chatState:{sessionId:'ordinary'}},
  ]}
  assert.deepEqual(botSessionOwner(state,'private'),{threadId:'b',stamp:'stamp'})
  assert.equal(botSessionOwner(state,'ordinary'),undefined)
  const guard = payload=>guardLegacyBotAccess('/app',state,payload)
  assert.doesNotThrow(()=>guard({threadId:'t',sessionId:'ordinary'}))
  assert.throws(()=>guard({threadId:'b'}))
  assert.throws(()=>guard({threadId:' t ',sessionId:'private'}))
  assert.throws(()=>guard({threadId:'t',sessionId:'unowned'}))
  assert.throws(()=>guard({sessionId:'private'}))
})

test('search uses the real owner for private chats, not the selected project or an internal path', () => {
  const {conversationSource} = load('./src/components/bots/navigation.ts')
  const projects = [{id:'studio',name:'Studio',path:'/work'}]
  assert.deepEqual(conversationSource({projectId:'bot-home:b',bot:{active:{name:'小满'}}},projects,'zh'),{name:'小满 · 私聊',path:''})
  assert.deepEqual(conversationSource({projectId:'studio'},projects,'en'),{name:'Studio',path:'/work'})
})
