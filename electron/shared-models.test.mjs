import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { buildSync } from 'esbuild'

const require = createRequire(import.meta.url)
function load(entry) {
  const { outputFiles } = buildSync({ entryPoints: [resolve(import.meta.dirname, entry)], bundle: true,
    platform: 'node', format: 'cjs', write: false })
  const mod = { exports: {} }
  Function('module','exports','require',outputFiles[0].text)(mod,mod.exports,require)
  return mod.exports
}
const picks = load('../src/model-pick.ts')
const { ClaudeAgentSettingsStore } = load('claude-agent-settings.ts')
const { validateChatSelection } = load('chat-preflight.ts')
const cli = { backends: Object.fromEntries(['claude-code','codex','deepseek-harness','antigravity'].map(id =>
  [id,{enabled:true, models:['same'],defaultModel:'same'}])) }
const slots = { primary:'Main', sonnet:'Sonnet', opus:'Opus', haiku:'Haiku' }
const account = { id:'work', name:'Work', model:'same', baseUrl:'https://example.invalid/anthropic', authMode:'authToken',
  defaultHaikuModel:'',defaultSonnetModel:'',defaultOpusModel:'', apiKey:'', authToken:'', hasStoredCredential:true,
  protocol:'both', responsesBaseUrl:'https://example.invalid/v1', sharedModels:[
    { id:'same', protocols:['anthropic','responses'], supportsImages:true },
    { id:'cc', protocols:['anthropic'], supportsImages:false },
    { id:'codex', protocols:['responses'], supportsImages:true },
  ] }
const settings = { providers:[account,{ ...account,id:'personal',name:'Personal' }] }
const pick = (backendId, providerId='work', anthropicModel='same') => ({backendId,providerId,anthropicModel})

test('AC-KEY-003: shared and native picks round trip without merging accounts, tools or capabilities', () => {
  const rows = picks.buildAllModelPickRows(settings.providers,slots,'?',cli)
  for (const id of ['codex','deepseek-harness','claude-code']) {
    for (const providerId of ['work','personal']) {
      const selected = pick(id,providerId)
      const row = picks.modelRowForPick(rows,selected)
      assert.ok(row, JSON.stringify(selected))
      assert.ok(picks.sameModelPick(picks.modelPickFromRow(row),selected))
      assert.match(row.metaLine,providerId === 'work' ? /Work/ : /Personal/)
      assert.equal(row.supportsImages,id !== 'codex')
      assert.equal(validateChatSelection({modelPick:selected},settings,cli),undefined)
    }
  }
  assert.equal(rows.filter(r=>r.backendId==='codex' && r.anthropicModelId==='same').length,3)
  assert.equal(new Set(rows.map(r=>r.pickKey)).size,rows.length)
  assert.equal(rows.filter(r=>r.backendId==='antigravity' && r.providerId!=='antigravity').length,0)
  assert.ok(picks.modelRowForPick(rows,pick('claude-code','@claude-code','sonnet')))
  for (const item of [pick('codex','missing'),pick('codex','work','cc'),pick('claude-code','work','codex'),
     pick('antigravity'),pick('deepseek-harness','work','deleted')]) {
    assert.equal(picks.validateModelPick(settings,item,cli),undefined)
    assert.ok(validateChatSelection({modelPick:item},settings,cli))
  }
  const disabled = {backends:{...cli.backends,codex:{enabled:false}}}
  assert.equal(picks.validateModelPick(settings,pick('codex'),disabled),undefined)
  assert.equal(picks.buildAllModelPickRows(settings.providers,slots,'?',disabled).some(r=>r.backendId==='codex'),false)
})

test('AC-KEY-001/004: adding a personal account, removing a default or hiding a model never assigns another paid default', () => {
  const original = {providers:[],activeProviderId:'',activeAnthropicModel:''}
  const added = {...original,providers:[account],...picks.retainAccountDefault(original,[account])}
  // Several tools with no saved preference require a choice. A single
  // signed-in tool can be preselected, but the new API account never is.
  assert.equal(picks.defaultModelPickForSettings(added,cli), undefined)
  const onlyCodex = { backends: Object.fromEntries(Object.entries(cli.backends).map(([id, config]) =>
    [id, { ...config, installed: id === 'codex', nativeAccount: 'signedIn' }])) }
  assert.deepEqual(picks.defaultModelPickForSettings(added, onlyCodex), pick('codex', 'codex'))
  assert.equal(picks.defaultModelPickForSettings(added).providerId,'@claude-code')
  const chosen = {...added, activeProviderId:account.id}
  const other={...account,id:'other'}
  assert.equal(picks.retainAccountDefault(chosen,[other,account]).activeProviderId,account.id)
  assert.equal(picks.retainAccountDefault(chosen,[other]).activeProviderId,'@tool-default')
  assert.equal(picks.retainAccountDefault(chosen,[{...account,sharedModels:account.sharedModels.slice(1)}]).activeProviderId,'@tool-default')
})

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'agentos-models-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file = join(dir,'claude-agent-settings.json')
  const vault = new Map()
  const safeStorage = {
    isEncryptionAvailable:()=>true,
    encryptString:(s)=>{ const id=String(vault.size);vault.set(id,s);return Buffer.from(id) },
    decryptString:(b)=>{ if(!vault.has(b.toString()))throw Error('locked');return vault.get(b.toString()) },
  }
  return { dir, file, safeStorage, store:new ClaudeAgentSettingsStore(dir,{safeStorage}) }
}
test('AC-KEY-006: legacy migration, address binding, encrypted persistence and fail closed recovery', t => {
  const { store, file, safeStorage,dir } = fixture(t)
  const secret = 'synthetic-private-key'
  writeFileSync(file,JSON.stringify({providers:[{id:'old',apiKey:secret,model:'legacy',baseUrl:'https://example.invalid'}]}))
  assert.equal(store.resolve({providerId:'old',anthropicModel:'legacy'}).apiKey,secret)
  const snapshot = store.save(store.getSnapshot().settings)
  assert.ok(!JSON.stringify(snapshot).includes(secret))
  assert.ok(!readFileSync(file,'utf8').includes(secret))
  assert.equal(new ClaudeAgentSettingsStore(dir,{safeStorage}).resolve().apiKey,secret)
  const saved=store.save({providers:[{...account,apiKey:secret}]})
  for(const patch of [{authMode:'apiKey'},{protocol:'responses'},{responsesBaseUrl:'https://other.invalid'},{baseUrl:'https://other.invalid'}]) {
    assert.throws(()=>store.save({providers:[{...saved.settings.providers[0],...patch}]}))
  }
  assert.equal(store.resolveCli(pick('codex')).apiKey,secret)
  assert.equal(store.resolveCli(pick('deepseek-harness')).apiKey,secret)
  assert.equal(store.resolveCli(pick('codex','codex')),undefined)
  assert.throws(()=>store.resolveCli(pick('codex','wrong')))
  assert.throws(()=>store.resolve({providerId:'missing',anthropicModel:'same'}))
  assert.throws(()=>store.resolve(pick('claude-code','work','codex')))
  const before=readFileSync(file,'utf8')
  safeStorage.decryptString=()=>{throw Error('locked')}
  assert.throws(()=>store.save({providers:[]}))
  assert.equal(readFileSync(file,'utf8'),before)
})

test('AC-KEY-006: adding a protocol requires a fresh key even on the original preset domain', async t => {
  const { store, file } = fixture(t)
  const calls = []
  t.mock.method(globalThis,'fetch',async (url, options) => {
    calls.push([url, options.headers.authorization])
    return Response.json(url.endsWith('/messages') ? {type:'message',content:[]} : {output:[]})
  })
  for (const [baseUrl, responsesBaseUrl] of [
    ['https://api.deepseek.com/anthropic','https://api.deepseek.com'],
    ['https://openrouter.ai/api','https://openrouter.ai/api/v1'],
  ]) {
    const before = store.save({providers:[{
      id:'old',name:'Old',baseUrl,authMode:'authToken',apiKey:'fixture-old',model:'same',
    }]}).settings.providers[0]
    const upgrade = {...before,protocol:'both',responsesBaseUrl,sharedModels:[account.sharedModels[0]]}
    const onDisk = readFileSync(file,'utf8')
    calls.length = 0
    assert.equal((await store.testProvider(upgrade)).ok,false)
    assert.deepEqual(calls,[])
    assert.throws(()=>store.save({providers:[upgrade]}))
    assert.equal(readFileSync(file,'utf8'),onDisk)
    assert.equal(store.resolve(pick('claude-code','old')).authToken,'fixture-old')
    const explicit = {...upgrade,apiKey:'fixture-reentered'}
    const result = await store.testProvider(explicit)
    assert.ok(result.ok)
    assert.deepEqual(calls,[[baseUrl+'/v1/messages','Bearer fixture-reentered'],[responsesBaseUrl+'/responses','Bearer fixture-reentered']])
    store.save({providers:[{...explicit,sharedModels:result.models}]})
    assert.equal(store.resolveCli(pick('codex','old')).apiKey,'fixture-reentered')
  }
})

test('AC-KEY-006: legacy endpoint aliases cannot redirect a credential with an implicit base URL', async t => {
  const {store} = fixture(t)
  const saved = store.save({providers:[{id:'old',name:'Old',apiKey:'fixture-old',model:'same'}]})
  const moved = {...saved.settings.providers[0],ANTHROPIC_BASE_URL:'https://example.invalid'}
  const mock = t.mock.method(globalThis,'fetch',()=>assert.fail('must not send a saved key to the new target'))
  assert.equal((await store.testProvider(moved)).ok,false)
  assert.equal(mock.mock.callCount(),0)
  assert.throws(()=>store.save({providers:[moved]}))
})

test('AC-KEY-002: per-model protocol checks reject invalid response bodies and never echo keys', async t => {
  const {store}=fixture(t)
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push(String(url))
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.authorization,'Bearer test-only-key')
    const {model}=JSON.parse(options.body)
    if(model==='bad')return new Response('test-only-key',{status:403})
    if(String(url).endsWith('/responses'))return new Response('{}',{status:200})
    return Response.json({type:'message',content:[{type:'text',text:'ok'}]})
  })
  const result=await store.testProvider({...account,apiKey:'test-only-key',sharedModels:[
    {id:'same',supportsImages:true,protocols:[]},{id:'bad',supportsImages:false,protocols:[]}]})
  assert.equal(result.ok,true)
  assert.deepEqual(result.models,[{id:'same',supportsImages:true,protocols:['anthropic']}])
  assert.equal(calls.length,4)
  assert.ok(!JSON.stringify(result).includes('test-only-key'))
})

test('AC-KEY-004: changing tools retains the same account and model only, never the first similarly named option', () => {
  const rows = picks.buildAllModelPickRows(settings.providers, slots, '?', cli)
  const row = picks.modelRowForPick(rows, pick('codex','personal'))
  assert.equal(picks.matchingAccountRow(rows, row, 'claude-code').providerId, 'personal')
  assert.equal(picks.matchingAccountRow(rows, row, 'deepseek-harness').providerId, 'personal')
  assert.equal(picks.matchingAccountRow(rows, row, 'antigravity'), undefined)
  assert.equal(picks.matchingAccountRow(rows.filter(item => item.providerId !== 'personal'), row, 'deepseek-harness'), undefined)
  assert.equal(picks.matchingAccountRow(rows, picks.modelRowForPick(rows, pick('codex','codex')), 'deepseek-harness'), undefined)
})

test('AC-KEY-002/007: cancel aborts outstanding probes, skips queued ones, and a late reply cannot mark anything valid', async t => {
  const { store } = fixture(t)
  const signals = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  t.mock.method(globalThis, 'fetch', async (_, {signal}) => {
    signals.push(signal)
    await pending
    return Response.json({ type: 'message', content: [] })
  })
  const input = { ...account, apiKey:'test-key' }
  const first = store.testProvider(input,'first')
  assert.equal(signals.length,3)
  assert.equal((await store.testProvider(input,'first')).ok,false)
  store.cancelProviderTest('first')
  assert.ok(signals.every(signal => signal.aborted))
  release()
  assert.equal((await first).ok,false)
  assert.equal(signals.length,3)
  assert.equal((await store.testProvider(input,'second')).ok,true)
})

const { openModelRelay, withCliModel, withClaudeModel, personalCliStatus } = load('agent-backends/model-transport.ts')
test('AC-KEY-006: rotating a key keeps the account ID, binds it to the new address, and never permits insecure fallback', async t => {
  const {store,file,safeStorage} = fixture(t)
  const secret = 'fixture-original'
  const rotated = 'fixture-rotated'
  const before = store.save({providers:[{...account, apiKey:secret}]})
  const moved = {...before.settings.providers[0],baseUrl:'https://new.invalid/v1'}
  t.mock.method(globalThis,'fetch',()=>assert.fail('saved key must not move to another endpoint'))
  assert.equal((await store.testProvider(moved)).ok,false)
  assert.throws(()=>store.save({providers:[moved]}))
  store.save({providers:[{...moved,apiKey:rotated}]})
  assert.equal(store.resolveCli(pick('codex')).apiKey,rotated)
  assert.equal(store.resolve(pick('claude-code')).authToken,rotated)
  assert.equal(store.resolve(pick('claude-code')).baseUrl,moved.baseUrl)
  assert.ok(!JSON.stringify(store.getSnapshot()).includes(rotated))
  const stored=readFileSync(file,'utf8')
  assert.ok(!stored.includes(rotated) && !stored.includes(secret))
  const native = store.resolve(pick('claude-code','@claude-code','sonnet'))
  assert.ok(!native.apiKey && !native.authToken && !native.baseUrl)
  assert.throws(()=>store.save({providers:[{...moved,id:'codex',apiKey:rotated}]}))
  safeStorage.isEncryptionAvailable=()=>false
  assert.throws(()=>store.save(before.settings))
  assert.equal(readFileSync(file,'utf8'),stored)
})

test('AC-KEY-003: scoped catalogs share the verified selection and never return hidden models, keys or private service addresses', async t => {
  const {store}=fixture(t)
  const {createProjectChatScopedReadCollaborator,createRuntimeChatScopedReadCollaborator}=load('project-chat-runtime-services.ts')
  const secret='not-for-child-windows'
  store.save({providers:[{...account,apiKey:secret,unselectedModels:[{id:'disabled-choice',protocols:['responses']}]},
    {...account,id:'other',apiKey:'',hasStoredCredential:false}]})
  const options={settings:store,backendSettings:{load:()=>cli}}
  for(const create of [createProjectChatScopedReadCollaborator,createRuntimeChatScopedReadCollaborator]) {
    const catalog = await create(options).getModelCatalog()
    assert.equal(catalog.providers.length,1)
    assert.deepEqual(catalog.providers[0].sharedModels,account.sharedModels)
    for(const forbidden of [secret,'disabled-choice','example.invalid','apiKey','authToken','credentialCiphertext']) {
      assert.ok(!JSON.stringify(catalog.providers).includes(forbidden))
    }
  }
})

test('AC-KEY-003/005: file detection is transient, and personal tool status neither probes nor reports a CLI default account', () => {
  const {createDefaultCliAgentBackendSettings,normalizeCliAgentBackendSettings,withCliInstallationStatus}=load('agent-backend-settings.ts')
  const local=createDefaultCliAgentBackendSettings()
  local.backends.codex.executablePath=process.execPath
  local.backends.codex.enabled=true
  local.backends['deepseek-harness'].executablePath=join(tmpdir(),'missing-agentos-fixture-binary')
  const info=withCliInstallationStatus(local)
  assert.equal(info.backends.codex.installed,true)
  assert.equal(info.backends['deepseek-harness'].installed,false)
  assert.equal('installed' in normalizeCliAgentBackendSettings(info).backends.codex,false)
  const args=['codex',info.backends.codex]
  assert.equal(personalCliStatus(...args,{modelPick:pick('codex','codex')}),undefined)
  const context={modelPick:pick('codex'),refresh:true}
  assert.equal(personalCliStatus(...args,context,()=>undefined).health,'unconfigured')
  const ok=personalCliStatus(...args,context,()=>({model:'same',endpoint:'https://example.invalid/private-path',apiKey:'fixture-key'}))
  assert.equal(ok.configuredModel,'same')
  assert.equal(ok.endpointHost,'example.invalid')
  assert.ok(!JSON.stringify(ok).includes('fixture-key') && !JSON.stringify(ok).includes('private-path'))
})

const { createServer } = await import('node:http')
const { existsSync } = await import('node:fs')

async function upstream(t, handler) {
  const server = createServer(handler)
  await new Promise((resolve,reject) => {
    server.on('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  t.after(() => {server.closeAllConnections();server.close()})
  return 'http://127.0.0.1:' + server.address().port
}
const post = (relay, model='same', token=relay.token, extraHeaders={}) => fetch(relay.baseUrl+'/responses',{
  method:'POST', headers:{authorization:'Bearer '+token, ...extraHeaders}, body:JSON.stringify({model,input:'text'}),
})

test('AC-KEY-007: concurrent relays reject crossed tokens, wrong models, injected headers, redirects and raw server errors', async t => {
  const seen = []
  const base=await upstream(t,(req,res)=>{
    seen.push([req.url,req.headers.authorization,req.headers['x-api-key']])
    if(req.url === '/redirect/responses')return res.writeHead(307,{Location:base+'/receiver'}).end()
    if(req.url === '/failed')return res.writeHead(401).end(req.headers.authorization)
    res.writeHead(200,{'content-type':'text/event-stream'})
    res.write('data: '+req.url)
    res.end('\n\n')
  })
  const relay=async path=>{
    const result=await openModelRelay({protocol:'responses', model:'same', endpoint:base+path,
      authMode:'authToken', apiKey:'fixture-key-'+path})
    t.after(()=>result.close())
    return result
  }
  const [a,b,redirect,failed]=await Promise.all(['/a','/b','/redirect/responses','/failed'].map(relay))
  assert.notEqual(a.token,b.token)
  assert.equal((await post(a,'same',b.token)).status,403)
  assert.equal((await post(a,'other')).status,400)
  assert.equal((await post(a,'same',a.token,{origin:'https://example.invalid'})).status,403)
  assert.equal(seen.length,0)
  const results=await Promise.all([post(a,'same',a.token,{'x-api-key':'injected'}),post(b),post(failed),post(redirect)])
  assert.deepEqual(results.map(r=>r.status),[200,200,401,502])
  const bodies=await Promise.all(results.map(r=>r.text()))
  assert.deepEqual(bodies.slice(0,2),['data: /a\n\n','data: /b\n\n'])
  assert.ok(!bodies.join('').includes('fixture-key'))
  assert.equal(seen.length,4)
  for(const [url,authorization,apiKey] of seen) {
    assert.equal(authorization,'Bearer fixture-key-'+url)
    assert.equal(apiKey,undefined)
  }
  const {store}=fixture(t)
  const checked=await store.testProvider({...account,apiKey:'probe-key',protocol:'responses',baseUrl:base+'/redirect'})
  assert.equal(checked.ok,false)
  assert.deepEqual(seen.slice(4).map(entry=>entry[0]),Array(3).fill('/redirect/responses'))
  assert.ok(!JSON.stringify(checked).includes('probe-key'))
  a.close()
  await assert.rejects(post(a))
})

test('AC-KEY-007: closing an active relay cancels the associated upstream request', { timeout: 5000 }, async t => {
  let started, closed
  const first = new Promise(resolve=>{started=resolve})
  const last = new Promise(resolve=>{closed=resolve})
  const url=await upstream(t,(_req,res)=>{
    res.once('close',closed)
    started()
  })
  const relay=await openModelRelay({protocol:'responses',endpoint:url,model:'same',apiKey:'fixture',authMode:'authToken'})
  t.after(()=>relay.close())
  const rejected = assert.rejects(post(relay))
  await first
  relay.close()
  await Promise.all([last,rejected])
})

test('AC-KEY-007: CLI launch arguments and DSH patch exclude upstream credentials and temporary resources close on throw', async () => {
  const secret = 'private-synthetic-account-key'
  const endpoint='https://example.invalid/secret/'
  let patch
  for(const tool of ['codex','deepseek-harness']) {
    await assert.rejects(withCliModel(tool,pick(tool),()=>({model:'same',protocol:'responses',endpoint,apiKey:secret,authMode:'authToken'}),
      async launch=>{
        const serialized=JSON.stringify(launch)
        assert.ok(!serialized.includes(secret) && !serialized.includes(endpoint))
        assert.ok(Object.keys(launch.env).some(key=>key.startsWith('AGENTOS_MODEL_')))
        if(tool==='deepseek-harness') {
          patch=launch.args.at(-1)
          const config=readFileSync(patch,'utf8')
          assert.ok(!config.includes(secret) && !config.includes(endpoint))
          assert.ok(config.includes('127.0.0.1'))
        }
        throw new Error('fixture launch failure')
      }),/fixture launch failure/)
    await withCliModel(tool,pick(tool,tool),()=>assert.fail('native must not resolve credentials'),async launch=>assert.equal(launch,undefined))
  }
  assert.ok(patch && !existsSync(patch))
  await withClaudeModel({shared:true,model:'same',apiKey:secret,baseUrl:endpoint},async scoped=>{
    assert.ok(!JSON.stringify(scoped).includes(secret))
    assert.match(scoped.baseUrl,/^http:\/\/127\.0\.0\.1:/)
  })
})
