import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
