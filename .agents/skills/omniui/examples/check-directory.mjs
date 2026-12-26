// Run in the installed Skill. All inputs are synthetic, under a disposable root.
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { build } from "../scripts/build.mjs"
import { createDiscovery, discover, parse, verifyDiscovery } from "../scripts/interface.mjs"

const root = mkdtempSync(join(tmpdir(), "directory-budget-"))
try {
  const site = join(root,"dist"), cfg = join(root,"cfg.json")
  const load = path => readFileSync(join(site,path),"utf8")
  function publish(rows, directoryBytes=2400) {
    writeFileSync(cfg,JSON.stringify({directoryBytes,public:rows.map(row=>({...row,proof:{reviewed:true}}))}))
    return build(cfg,site)
  }
  const rows = Array.from({length:1071},(_,i)=>({
    kind:"Capability",id:"item"+i,label:"📚".repeat(150),
  }))
  rows.unshift({kind:"Template",id:"item"})
  rows.push({kind:"Action",id:"archive",ref:"item",effect:"归档",confirm:"required"})
  const first = publish(rows)
  assert(first.catalogParts > 1)
  const second = first.catalogPath.replace(".md","-2.md")
  const visited = new Set(), ids = new Set()
  function visit(path) {
    assert(!visited.has(path))
    visited.add(path)
    const body = load(path)
    assert(Buffer.byteLength(body) <= 2400 && !body.includes("�"))
    for (const item of parse(body).slice(1)) ids.add(item.id)
    const links = [...body.matchAll(/^- \[(.*?)\]\(([^)]+)\)$/gm)]
    assert.equal(new Set(links.map(m=>m[1])).size, links.length)
    for(const [, ,next] of links) visit(next)
  }
  visit(first.path)
  assert.deepEqual(ids,new Set(rows.map(x=>x.id)))
  const counts=new Map()
  const cached=createDiscovery(path=>{
    counts.set(path,(counts.get(path)??0)+1)
    return load(path)
  })
  const group=await Promise.all(Array.from({length:50},cached))
  const index=group[0]
  assert(group.every(x=>x===index))
  assert.equal(await cached(),index)
  assert.equal(counts.get(second),1)
  assert.equal(counts.get(first.path),2)
  assert.deepEqual(index.rows.slice(1),rows)
  assert.equal(index.find("item1070")[0].id,"item1070")
  assert.equal((await verifyDiscovery(load)).declarations,rows.length)
  await assert.rejects(verifyDiscovery(p=>{
    if (p===second) throw Error("blocked shard")
    return load(p)
  }),/blocked shard/)
  await assert.rejects(discover(p=>p===second ? load(p).slice(0,-5) : load(p)), /incomplete catalog part/)
  await assert.rejects(discover(p=>load(p===second ? first.catalogPath : p)), /invalid catalog part/)
  await assert.rejects(discover(p=>p===second ? load(p).replace('id="item1070"','id="item0"') : load(p)), /duplicate id/)
  await assert.rejects(discover(p=>p===first.path ? load(p).replace(/parts="\d+"/,'parts="129"') : load(p)), /invalid catalog size/)
  console.log("PASS",visited.size,"budgeted documents, unique labels, cross-part references, preflight and cache")

  let switched=false
  const fresh=await discover(path=>{
    const doc=load(path)
    if (!switched && path===first.path) {
      switched=true
      publish([{kind:"Capability",id:"settings",detailRows:[{kind:"Capability",id:"settings",purpose:"设置"}]}])
    }
    return doc
  })
  assert.equal(fresh.rows[1].id,"settings")
  assert(!existsSync(join(site,second)))
  const next=await cached()
  assert.notEqual(next,index)
  assert.equal(next.revision,fresh.revision)
  assert.equal((await verifyDiscovery(load)).details,1)
  await next.detail("settings",()=>true)
  await assert.rejects((await cached()).detail("settings",()=>false),/denied/)
  await assert.rejects(verifyDiscovery(p=>{
    if (p.includes("/settings-")) throw Error("blocked detail")
    return load(p)
  }),/blocked detail/)
  assert.throws(()=>publish([{kind:"Capability",id:"long",label:"超".repeat(900)}]),/exceeds directory budget/)
  assert.equal((await cached()).revision,next.revision)
  console.log("PASS catalog rollover during load, stale cleanup, detail authorization and oversized atomic row")
} finally {
  rmSync(root,{recursive:true,force:true})
}
