import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { build } from "../scripts/build.mjs"
import { createDiscovery, verifyDiscovery } from "../scripts/interface.mjs"
import { suggest } from "../scripts/suggest.mjs"

const root=mkdtempSync(join(tmpdir(),"navigation-vocabulary-"))
try {
  const cfg=join(root,"interface.json"), out=join(root,"dist"), vocabulary="/interface/vocabulary.md"
  const target="research.board", pair={heard:"切到研究版。",expected:"切到研究板",target}
  const draft=suggest([pair,{...pair,heard:"把研究版调出来",expected:"把研究板调出来"}])
  assert.deepEqual(draft.vocabulary,[{from:"研究版",to:"研究板",target,reviewed:false,count:2}])
  const rule={...draft.vocabulary[0],reviewed:true}
  const publish=(rules,options)=>{
    writeFileSync(cfg,JSON.stringify({public:[{kind:"Capability",id:target,label:"研究板",proof:{reviewed:true}}],vocabulary:rules}))
    return build(cfg,out,options)
  }
  assert.equal(publish(draft.vocabulary).pending.length,1)
  const file=join(out,vocabulary)
  assert(!existsSync(file))
  const result=publish([rule,rule])
  assert.deepEqual(publish([rule],{check:true}).changed,[])
  const read=p=>readFileSync(join(out,p),"utf8")
  assert.equal(read(vocabulary).match(/<Correction /g).length,1)
  assert(!read(vocabulary).includes("切到"))
  const resolver=s=>s==="帮我打开研究板" ? target : undefined
  const get=createDiscovery(read), index=await get()
  assert.equal(index.correctNavigation("帮我打开研究版",resolver).target,target)
  assert(!index.overview().includes("研究版"))
  assert.equal((await verifyDiscovery(read)).revision,result.revision)
  for (const replacement of ["","stale",read(vocabulary).replace(result.revision,"old")]) {
    let bad=true
    const broken=p=>bad && p===vocabulary ? replacement : read(p)
    const retry=createDiscovery(broken)
    assert.equal((await retry()).find("研究板")[0].id,target)
    assert.equal((await retry()).correctNavigation("帮我打开研究版",resolver),undefined)
    await assert.rejects(verifyDiscovery(broken),/vocabulary/)
    bad=false
    assert.equal((await retry()).correctNavigation("帮我打开研究版",resolver).target,target)
  }
  assert.throws(()=>publish([rule,{...rule,to:"研究所"}]),/conflicting/)
  assert.throws(()=>publish([{...rule,target:"private"}]),/target/)
  assert.equal((await get()).revision,result.revision)
  publish([])
  assert(!existsSync(file))
  assert.equal((await get()).correctNavigation("帮我打开研究版",resolver),undefined)
  writeFileSync(file,"manual")
  assert.throws(()=>publish([rule]),/unmanaged/)
  assert.equal(read(vocabulary),"manual")
  console.log("PASS single vocabulary, private drafts, scope, preflight, recovery and removal")
} finally {
  rmSync(root,{recursive:true,force:true})
}
