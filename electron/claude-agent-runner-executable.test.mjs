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
