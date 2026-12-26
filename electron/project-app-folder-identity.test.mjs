import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const temporary = realpathSync(mkdtempSync(join(tmpdir(),'agentos-folder-grant-')))
after(() => rmSync(temporary, { recursive:true, force:true }))
const bundle = join(temporary, 'folders.mjs')
await build({
  entryPoints: ['electron/project-app/folder-identity.ts'], outfile: bundle,
  platform:'node', format:'esm', bundle:true,
})
const { pageFoldersGranted, prepareAppGrant, validPageFolderGrants } = await import(pathToFileURL(bundle).href)
const first = '1'.repeat(64), second = '2'.repeat(64)

function make() {
  const base = mkdtempSync(join(temporary,'case-'))
  const [primary, extra, source] = ['project','material','app'].map(name => {
    const path = join(base,name)
    mkdirSync(path)
    return path
  })
  const folders = [{path:primary},{path:extra}]
  const app = (state={}, key=first, root=source) => prepareAppGrant(state,key,folders,
    { revision:key,manifest:{api:2,mode:'web',permissions:['agent']} },root)
  const grant = app()
  const state = {active:first, ...grant.update({})}
  const hide = path => renameSync(path, path+'.old')
  const restore = path => renameSync(path+'.old', path)
  const replace = path => { hide(path); mkdirSync(path) }
  return {primary,extra,source,folders,app,grant,state,hide,restore,replace}
}

for (const name of ['primary','extra','source']) {
  test('AC-APP-006/024 api:2 detects replacement of the same '+name+' path before consent and in background', () => {
    const f=make()
    const pending=f.app({},second)
    assert.ok(f.app(f.state).trusted)
    assert.equal(f.grant.current(),true)
    f.replace(f[name])
    assert.equal(pending.unchanged(),false)
    assert.throws(() => pending.update(f.state),/目录/)
    assert.equal(f.grant.current(),false)
    const recheck=f.app(f.state)
    assert.equal(recheck.trusted,false)
    assert.equal(recheck.changed,true)
    const replacement={...f.state,...recheck.update(f.state)}
    assert.equal(f.app(replacement).trusted,true)
    assert.equal(f.grant.current(),false, 'new approval does not rebind the old observer')
    assert.equal(validPageFolderGrants(replacement.pageFolderGrants),true)
  })
}

test('AC-APP-006 api:2 uses the actual cached release origin and keeps version grants independent', () => {
  const f=make()
  writeFileSync(join(f.source,'client.ts'),'content changes stay under source snapshot checks')
  writeFileSync(join(f.extra,'item.txt'),'ordinary document')
  assert.ok(f.app(f.state).trusted)
  assert.ok(f.grant.current())
  const otherSource=join(f.primary,'another-source')
  mkdirSync(otherSource)
  const alternate=f.app(f.state,first,otherSource)
  assert.equal(alternate.trusted,false)
  assert.equal(alternate.changed,true)
  const newer=f.app(f.state,second,otherSource)
  const state={...f.state,...newer.update(f.state),active:second,previous:first}
  assert.ok(f.app(state,first,f.source).trusted)
  assert.ok(f.app(state,second,otherSource).trusted)
  f.replace(f.source)
  assert.equal(f.app(state,first,f.source).trusted,false)
  assert.ok(f.app(state,second,otherSource).trusted)
})

test('AC-APP-024 known api:2 material or app sources can be offline, replacement requires a new grant', () => {
  for (const name of ['extra','source']) {
    const f=make()
    f.hide(f[name])
    const offline=f.app(f.state)
    assert.ok(offline.offline)
    assert.ok(offline.trusted)
    assert.ok(offline.current())
    assert.deepEqual(offline.update(f.state).pageFolderGrants,f.state.pageFolderGrants)
    f.restore(f[name])
    assert.equal(offline.unchanged(),false)
    assert.equal(offline.current(),true)
    assert.ok(f.app(f.state).trusted)
    f.replace(f[name])
    assert.equal(offline.current(),false)
    assert.equal(f.app(f.state).trusted,false)
  }
})

test('AC-APP-024 a root first observed offline is not automatically enrolled on connection', () => {
  const f=make()
  f.hide(f.extra)
  const grant=f.app({})
  assert.ok(grant.offline)
  const known=grant.update({})
  f.restore(f.extra)
  assert.equal(grant.current(),false)
  assert.equal(f.app(known).changed,true)
  assert.equal(f.app(known).trusted,false)
})

test('AC-APP-024 unavailable primary and linked replacements cannot be used as offline materials', () => {
  const f=make()
  f.hide(f.primary)
  assert.equal(f.grant.current(),false)
  assert.throws(()=>f.app(f.state),/目录/)
  for(const name of ['primary','extra','source']) {
    const g=make()
    g.hide(g[name])
    symlinkSync(g[name]+'.old',g[name],process.platform==='win32'?'junction':'dir')
    assert.equal(g.grant.current(),false)
    assert.equal(g.grant.unchanged(),false)
    assert.throws(()=>g.app(g.state),/目录/)
  }
})

test('AC-APP-024 api:2 cannot reuse missing, legacy or revoked proofs, even with no extra folders', () => {
  const f=make()
  const app={revision:first,manifest:{api:2,mode:'native',permissions:[]}}
  const one=state=>prepareAppGrant(state,first,f.folders.slice(0,1),app,f.source)
  const old={active:first,grants:[first]}
  assert.equal(one(old).trusted,false)
  const granted=one(old).update(old)
  assert.equal(one(granted).trusted,true)
  assert.equal(one({...granted,grants:[]}).trusted,false)
  assert.equal(one({...granted,pageFolderGrants:{[first]:[]}}).trusted,false)
  assert.equal(pageFoldersGranted(granted,first,f.folders.slice(0,1)),false)
  f.replace(f.primary)
  assert.equal(one(granted).trusted,false)
})

test('AC-APP-033 api:1 keeps ordinary path grants and legacy reading collection enrollment', () => {
  const f=make()
  const app=(state,permissions=[])=>prepareAppGrant(state,first,f.folders,{revision:first,manifest:{api:1,permissions}},f.source)
  const ordinary=app({},['files.read']).update({})
  assert.equal(ordinary.pageFolderGrants,undefined)
  const legacy={active:first,grants:[first]}
  const firstSeen=app(legacy,['reading'])
  assert.ok(firstSeen.trusted)
  const page=firstSeen.update(legacy)
  assert.equal(page.pageFolderGrants[first].length,1)
  assert.ok(pageFoldersGranted(page,first,f.folders))
  f.replace(f.primary)
  f.replace(f.source)
  assert.ok(app(page,['reading']).trusted)
  f.replace(f.extra)
  assert.equal(pageFoldersGranted(page,first,f.folders),false)
  assert.equal(app(page,['reading']).trusted,false)
  assert.ok(app(ordinary,['files.read']).trusted)
})
