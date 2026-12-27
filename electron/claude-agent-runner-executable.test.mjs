import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { buildSync } from 'esbuild'

const result = buildSync({entryPoints:['electron/agent-backends/claude-code/adapter.ts'],platform:'node',format:'cjs',bundle:true,write:false,packages:'external'})
const mod = {exports:{}}
Function('exports','module','require',result.outputFiles[0].text)(mod.exports,mod,createRequire(import.meta.url))
const { ClaudeCodeBackendAdapter } = mod.exports

for (const enabled of [true,false]) {
  test('AC-CLI-007 Claude ' + (enabled ? 'missing custom path' : 'disabled') + ' never launches or resolves credentials',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'agentos-claude-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const path=join(dir,'claude')
    if(!enabled) writeFileSync(path,'#!/bin/sh\nexit 1',{mode:0o700})
    const adapter=new ClaudeCodeBackendAdapter({
      appRoot:dir, resolveTool:()=>({enabled,executablePath:path}), resolveConfig:()=>assert.fail('credential access'),
    })
    assert.equal(adapter.kind,'cli')
    assert.equal((await adapter.checkAvailability()).available,false)
    const events=[]
    await adapter.runTurn({emit:e=>events.push(e)})
    assert.equal(events[0].code,'backend_disabled')
    assert.equal((await adapter.getStatus({refresh:true})).health,'unconfigured')
    assert.equal((await adapter.rewindFiles({payload:{}})).ok,false)
  })
}

test('AC-CMP-02 Claude retries only an explicit Auto rejection before the user frame', { timeout: 12000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agentos-claude-mode-'))
  t.after(() => rmSync(dir, { recursive:true, force:true }))
  for (const refusal of ['legacy', 'account', 'after-send', 'unrelated']) {
    const path = join(dir, 'claude-' + refusal)
    writeFileSync(path, `#!/usr/bin/env node
      const mode = process.argv[process.argv.indexOf('--permission-mode') + 1]
      if (process.argv.includes('--setting-sources') || process.argv.includes('--strict-mcp-config')) throw Error('native settings disabled in normal chat')
      if (process.env.AGENTOS_MEMORY_HOST !== '1') throw Error('duplicate memory hook')
      const refusal = require('node:path').basename(__filename).slice('claude-'.length)
      const log = value => require('node:fs').appendFileSync(__filename + '.log', value + '\\n')
      log(mode + ':' + process.argv[process.argv.indexOf('--resume') + 1])
      const send = value => console.log(JSON.stringify(value))
      require('node:readline').createInterface({ input:process.stdin }).on('line', line => {
        const frame = JSON.parse(line)
        if (frame.type === 'control_request') {
          const id = frame.request_id
          if (frame.request.subtype === 'initialize' && mode === 'auto' && refusal !== 'after-send') {
            if (refusal === 'legacy') {
              console.error("error: option '--permission-mode <mode>' argument 'auto' is invalid. PRIVATE_DETAIL")
              return
            }
            const error = refusal === 'account' ? 'Auto mode is not available for this account. PRIVATE_DETAIL' : 'Authentication failed.'
            send({ type:'control_response', response:{ request_id:id, subtype:'error', error } })
            return
          }
          send({ type:'control_response', response:{ request_id:id, subtype:'success', response:{} } })
        } else if (frame.type === 'user') {
          log('user')
          send({ type:'result', session_id:'existing', is_error:refusal === 'after-send',
            result:refusal === 'after-send' ? 'Auto mode is not available' : 'ok' })
        }
      })
    `, { mode:0o700 })
    const adapter = new ClaudeCodeBackendAdapter({
      appRoot:dir, resolveTool:() => ({ enabled:true, executablePath:path }),
      resolveConfig:() => ({ native:true, model:'opus', configSource:'settings', supportsImages:true, apiKey:'', baseUrl:'', authToken:'' }),
      resolveWebSearchSettings:() => undefined,
    })
    const events = []
    await adapter.runTurn({
      requestId:'r', threadId:'t', assistantMessageId:'a', sessionId:'existing', cwd:dir,
      permissionMode:'auto', effectivePermissionMode:'auto', agentModeSettings:{ enabled:false, mcpServers:[] },
      prompt:'fixture', attachments:[], abortSignal:AbortSignal.timeout(4000), emit:e => events.push(e),
    })
    const log = readFileSync(path + '.log','utf8').trim().split('\n')
    if (refusal === 'unrelated' || refusal === 'after-send') {
      assert.deepEqual(log, refusal === 'unrelated' ? ['auto:existing'] : ['auto:existing','user'])
      assert.ok(events.some(e => e.type === 'error'))
    } else {
      assert.deepEqual(log, ['auto:existing','default:existing','user'])
      assert.ok(events.some(e => e.type === 'agent_activity' && e.title.includes('询问')))
      assert.ok(events.some(e => e.type === 'result' && e.result === 'ok'))
      assert.doesNotMatch(JSON.stringify(events), /PRIVATE_DETAIL/)
    }
  }
})

// Keep the real adapter / CLI session / stdio protocol, with an isolated executable that never contacts a model.
test(
  'MCP status follows a live Claude turn, drops stale success on read failure, and clears on close',
  { timeout: 20000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'agentos-mcp-turn-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'claude')
    writeFileSync(
      path,
      `#!/usr/bin/env node
    const fs = require('node:fs')
    let finished = false
    const send = value => console.log(JSON.stringify(value))
    require('node:readline').createInterface({ input:process.stdin }).on('line', line => {
      const frame = JSON.parse(line)
      if (frame.type === 'user') {
        send({type:'system', subtype:'init', session_id:'local', mcp_servers:[{ name:'docs', status:'pending' }]})
        return
      }
      if (frame.type !== 'control_request') return
      const response = { request_id:frame.request_id, subtype:'success', response:{} }
      if (frame.request.subtype === 'mcp_status') {
        const status = fs.readFileSync(__filename+'.state', 'utf8')
        if (status === 'error') Object.assign(response,{subtype:'error',error:'fixture unavailable'})
        else {
          response.response.mcpServers = [{name:'docs',status:status==='finish'?'connected':status,tools:[{name:'read'}]}]
          if (status === 'finish' && !finished) {
            finished = true
            send({type:'result',session_id:'local',result:'ok'})
          }
        }
      }
      send({type:'control_response',response})
    })
  `,
      { mode: 0o700 },
    )
    const adapter = new ClaudeCodeBackendAdapter({
      appRoot: dir,
      resolveTool: () => ({ enabled: true, executablePath: path }),
      resolveConfig: () => ({
        native: true,
        model: 'local',
        configSource: 'settings',
        apiKey: '',
        authToken: '',
        baseUrl: '',
      }),
      resolveWebSearchSettings: () => undefined,
    })
    const context = { threadId: 'fixture', cwd: dir }
    const status = async (value) => {
      writeFileSync(path + '.state', value)
      return (await adapter.getStatus(context)).mcpServers ?? []
    }
    const ready = Promise.withResolvers()
    const controller = new AbortController()
    t.after(() => controller.abort())
    const run = adapter.runTurn({
      ...context,
      requestId: 'r',
      assistantMessageId: 'a',
      permissionMode: 'default',
      effectivePermissionMode: 'default',
      agentModeSettings: {
        mcpServers: [
          {
            name: 'docs',
            configSignature: 'rev',
            enabled: true,
            transport: 'http',
            url: 'https://docs.invalid/mcp',
            headers: {},
          },
        ],
      },
      prompt: 'fixture',
      attachments: [],
      abortSignal: controller.signal,
      emit: (e) => {
        if (e.type === 'session_start') ready.resolve()
        if (e.type === 'error') ready.reject(Error(e.message))
      },
    })
    try {
      await ready.promise
      assert.equal((await status('pending'))[0].status, 'pending')
      const [connected] = await status('connected')
      assert.equal(connected.status, 'connected')
      assert.equal(connected.toolCount, 1)
      assert.equal(connected.configSignature, 'rev')
      assert.ok(!(await status('error')).some((s) => s.status === 'connected'))
      assert.equal((await status('connected'))[0].status, 'connected')
      await status('finish')
      await run
      assert.deepEqual((await adapter.getStatus(context)).mcpServers ?? [], [])
    } finally {
      controller.abort()
      await run
    }
  },
)

test('Claude retries a missing conversation only before sending, never after a tool or auth failure', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agentos-claude-resume-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  for (const scenario of ['missing','tool','auth','cancel','version']) {
    const path = join(dir, scenario)
    writeFileSync(path, `#!/usr/bin/env node
      const resume = process.argv.includes('--resume')
      const mode = require('node:path').basename(__filename)
      if(mode==='version') {
        require('node:fs').appendFileSync(__filename+'.log','start')
        console.error("error: unknown option '--fixture'")
        process.exit(1)
      }
      const send = value => console.log(JSON.stringify(value))
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const f = JSON.parse(line)
        if (f.type === 'control_request') {
          const response = {request_id:f.request_id,subtype:'success',response:{}}
          if (resume && mode === 'missing') Object.assign(response,{subtype:'error',error:'No conversation found with session ID.'})
          send({type:'control_response',response})
        }
        if (f.type !== 'user') return
        require('node:fs').appendFileSync(__filename + '.log',resume ? 'resume' : 'fresh')
        if (resume && mode === 'tool') send({type:'assistant',message:{id:'m',content:[{type:'tool_use',name:'Read',id:'r1',input:{}}]}})
        if (mode === 'cancel') {
          send({type:'control_request',request_id:'p',request:{subtype:'can_use_tool',tool_name:'Read',tool_use_id:'r1',input:{}}})
          send({type:'control_cancel_request',request_id:'p'})
          setTimeout(()=>send({type:'result',session_id:'existing',result:'done'}),120)
          return
        }
        send({type:'result',session_id:resume?'existing':'new',is_error:resume,
          result:resume ? (mode === 'auth'?'authentication session expired':'No conversation found with session ID.') : 'done'})
      })
    `, { mode:0o700 })
    const adapter = new ClaudeCodeBackendAdapter({
      appRoot:dir, resolveTool:() => ({ enabled:true, executablePath:path }),
      resolveConfig:() => ({ native:true, model:'opus', configSource:'settings', supportsImages:true, apiKey:'', baseUrl:'', authToken:'' }),
      resolveWebSearchSettings:() => undefined,
    })
    const events = []
    let approvals = 0
    await adapter.runTurn({
      requestId:'r', threadId:'t', assistantMessageId:'a', sessionId:'existing', cwd:dir,
      permissionMode:'default', effectivePermissionMode:'default', agentModeSettings:{ enabled:false, mcpServers:[] },
      prompt:'fixture', attachments:[], abortSignal:AbortSignal.timeout(4000), emit:e => events.push(e),
      checkRuntimeMutation:async()=>{await new Promise(r=>setTimeout(r,45));return {allowed:true}},
      requestPermission:async()=>{approvals++;return {behavior:'allow'}}, notifyBeforeTool(){}, notifyAfterTool(){},
    })
    if (scenario === 'version') {
      assert.equal(readFileSync(path+'.log','utf8'),'start')
      assert.equal(events.at(-1).code,'cli_version_unsupported')
      assert.match(events.at(-1).message,/更新.*指定新版/)
    } else assert.equal(readFileSync(path+'.log','utf8'),scenario === 'missing'?'fresh':'resume',scenario)
    assert.equal(approvals,0)
    assert.deepEqual(events.filter(e=>['error','result'].includes(e.type)).map(e=>e.type),
      [scenario === 'missing' || scenario === 'cancel' ? 'result':'error'],scenario)
  }
})

test('Claude does not wait forever for an inherited stdout after the launcher exits', async t => {
  const dir = mkdtempSync(join(tmpdir(),'agentos-claude-exit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path = join(dir,'claude')
  writeFileSync(path,`#!/usr/bin/env node
    process.stdin.once('data',()=>{
      require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},3200)'],{stdio:['ignore','inherit','inherit']}).unref()
      process.exit(3)
    })
  `,{mode:0o700})
  const adapter = new ClaudeCodeBackendAdapter({
    appRoot:dir,resolveTool:()=>({enabled:true,executablePath:path}),
    resolveConfig:()=>({native:true,model:'opus',configSource:'settings',supportsImages:true,apiKey:'',baseUrl:'',authToken:''}),
    resolveWebSearchSettings:()=>undefined,
  })
  const events=[]
  await adapter.runTurn({
    requestId:'exit',threadId:'t',assistantMessageId:'a',cwd:dir,
    effectivePermissionMode:'default',agentModeSettings:{enabled:false,mcpServers:[]},
    prompt:'fixture',attachments:[],abortSignal:AbortSignal.timeout(2000),emit:e=>events.push(e),
  })
  assert.deepEqual(events.map(e=>e.type), ['error'])
})
