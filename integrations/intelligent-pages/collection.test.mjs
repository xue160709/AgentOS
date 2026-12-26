import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

const root = join(import.meta.dirname, '../..')
const mod = { exports: {} }
const bundle = buildSync({ stdin: { contents: `
  export * from './src/project-app/collection'
  export * from './electron/project-app/source'
  export * from './electron/project-app/releases'
  export * from './electron/project-app/folder-identity'
  export * from './electron/project-app/data'
  export * from './integrations/intelligent-pages/collection'
  export * from './integrations/intelligent-pages/peer-link'
  export { createPageServices } from './integrations/intelligent-pages/host'
`, resolveDir: root }, platform: 'node', bundle: true, write: false, format: 'cjs', external:['electron'] })
const require = createRequire(import.meta.url)
Function('module', 'require', bundle.outputFiles[0].text)(mod, name => name === 'electron' ? {} : require(name))
const { AppData, AppReleases, appBinding, snapshotApp, digest, prepareProjectSpace, readingCollection,
  COLLECTION_ITEMS, collectionLibraries, bundledColumn } = mod.exports

function setup(t, slugs = ['desk', 'reports', 'hci', 'ontology', 'writing']) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'reading-collection-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const collectionRoot = join(dir, 'projects')
  const base = join(dir, 'storage')
  const libraries = Object.fromEntries(['agent', 'knowledge', 'hci'].map(key => {
    const path = join(dir, key)
    mkdirSync(path)
    return [key, path]
  }))
  execFileSync(process.execPath, [join(root,'examples/project-apps/prepare-collection.mjs'), collectionRoot], {stdio:'pipe'})
  const members = new Map()
  const projects = []
  const requests = []
  for (const item of COLLECTION_ITEMS.filter(i => slugs.includes(i.slug))) {
    const path = join(collectionRoot, item.slug)
    const space = prepareProjectSpace({ type: 'project.configure', name: item.name, source: path,
      paths: [path, ...collectionLibraries(item).map(key => libraries[key])], home: 'import', collectionRoot })
    const project = { id: item.slug + '-id', name: item.name, path, space }
    const store = new AppReleases(base, project)
    const app = snapshotApp(space.home.root)
    assert.equal(bundledColumn(app)?.slug, item.slug)
    store.cache(app)
    const binding = appBinding(project)
    store.write({ active: app.revision, grants: [digest([binding, app.revision])], linkedRoot: binding.root })
    const opts = { base, projectId: project.id, projects: () => projects, folders: space.folders, check() {},
      confirm: async (title, detail) => { requests.push({title,detail}); return true } }
    const data = new AppData({ ...opts, directory: store.data })
    members.set(item.slug, { project, store, app, data, opts, start: () => readingCollection(opts),
      sourceId: space.folders[1].id })
    projects.push(project)
  }
  return { members, projects, libraries, requests }
}

test('only the twenty official two-file entries can join, including the original calendar and reports', async t => {
  const { members, requests, projects, libraries } = setup(t, COLLECTION_ITEMS.map(x => x.slug))
  const before = JSON.stringify(projects)
  const start = members.get('desk').start()
  assert.equal((await start.session()).count, 20)
  assert.equal((await start.session()).linked, false)
  assert.equal((await start.session()).folders.length, 2)
  assert.equal(await start.toggle(true), true)
  assert.equal(requests.length, 1)
  for (const item of COLLECTION_ITEMS) assert.ok(requests[0].detail.includes(item.name))
  for (const path of Object.values(libraries)) assert.ok(requests[0].detail.includes(path))
  const scope = await members.get('hci').start().session()
  assert.equal(scope.preferredSource, 'atlas')
  assert.equal(scope.writingId, members.get('writing').project.id)
  assert.equal(scope.followersId, members.get('followers').project.id)
  assert.deepEqual(new Set(scope.folders.slice(1).map(f=>f.path)), new Set(Object.values(libraries)))
  assert.equal(JSON.stringify(projects), before)
  const { app } = members.get('reports')
  assert.equal(bundledColumn({...app, files:{ ...app.files, 'client/App.tsx': app.files['client/App.tsx'] + '// replacement' }}), undefined)
  assert.equal(bundledColumn({...app, files:{ ...app.files, 'server/index.ts': '' }}), undefined)
  assert.equal(bundledColumn({...app, manifest:{...app.manifest,permissions:['reading','node']}}), undefined)
})

test('association is optional, copies original marks and shelf once, and retains private local settings', async t => {
  const { members } = setup(t)
  const desk = members.get('desk'), report = members.get('reports'), writer = members.get('writing')
  desk.opts.confirm = async () => false
  assert.equal(await desk.start().toggle(true), false)
  assert.equal((await writer.start().session()).linked, false)
  const old = { id:'A', title:'甲', url:'/read/A', date:'', group:'' }
  await report.data.call('preferences.set', ['reader.reports.' + report.sourceId + '.settings', { raw:true, saved:[old] }])
  await desk.data.call('preferences.set', ['reader.reports.' + desk.sourceId + '.settings', { saved:[{...old,note:'第二版'}] }])
  const shelf = { materials:[{id:'A'}], posts:[], uses:[], relations:[] }
  await report.data.call('preferences.set', ['reader.shelf.v1',shelf])
  const group = report.start()
  await group.toggle(true)
  const shared = writer.start()
  const marks = await shared.preference('get',['reader.saved.v1'], writer.data)
  assert.equal(marks.length,2)
  assert.equal(new Set(marks.map(x=>x.slot || x.id)).size,2)
  assert.deepEqual(await shared.preference('get',['reader.shelf.v1'], writer.data),shelf)
  for (const key of ['writing.last-document.v1','reader.followers.v1.abc','reader.reports.test.last','reader.audit.v1.abc.other key']) {
    await group.preference('set',[key,'private'],report.data)
    assert.equal(await shared.preference('get',[key],writer.data),null)
  }
  const decisions = {version:1,records:[{event:'one'}]}
  await group.preference('set',['reader.decisions.v1.'+report.sourceId, decisions],report.data)
  assert.deepEqual(await shared.preference('get',['reader.decisions.v1.'+writer.sourceId],writer.data),decisions)
  await group.preference('set',['reader.saved.v1',[]],report.data)
  await group.toggle(false)
  await assert.rejects(shared.preference('get',['reader.saved.v1'],writer.data), /授权|目录/)
  assert.deepEqual(await report.data.call('preferences.get',['reader.shelf.v1']),shelf)
  assert.deepEqual((await report.data.call('preferences.get',['reader.reports.' + report.sourceId + '.settings'])).saved,[old])
  await group.toggle(true)
  assert.deepEqual(await group.preference('get',['reader.saved.v1'],report.data),[])
})

test('未关联书桌只提供已授权来源的导航，确认后共享，解除后恢复原笔记', async t => {
  const { members, requests } = setup(t, ['today', 'desk', 'reports', 'writing'])
  const today = members.get('today'), desk = members.get('desk'), reports = members.get('reports')
  const key = 'reader.reports.' + today.sourceId + '.settings'
  const mark = { id:'A', title:'合成报告', url:'/read/A', note:'留在今天的笔记' }
  await today.data.call('preferences.set', [key, { saved:[mark] }])
  const state = reports.store.read()
  reports.store.write({...state, grants:[]})
  const current = desk.start()
  const sources = current.deskSources()
  assert.deepEqual(sources,[{slug:'today', name:'今天'}])
  assert.equal(current.deskTarget('today'), today.project.id)
  for (const target of ['reports','writing','desk','../reports',today.project.id]) assert.equal(current.deskTarget(target),undefined)
  assert.equal(await current.preference('get',['reader.saved.v1'],desk.data), null)
  assert.equal(await current.toggle(true), true)
  assert.match(requests.at(-1).detail, /复制.*收藏.*笔记.*素材/)
  assert.match(requests.at(-1).detail, /解除关联.*保留.*不会写回/)
  assert.doesNotMatch(requests.at(-1).detail, /日报|留在今天的笔记/)
  assert.deepEqual(await current.preference('get',['reader.saved.v1'],desk.data), [mark])
  assert.equal(await current.toggle(true),false)
  assert.equal(await current.toggle(false),true)
  assert.equal(await current.preference('get',['reader.saved.v1'],desk.data), null)
  assert.deepEqual((await today.data.call('preferences.get',[key])).saved,[mark])
  assert.equal(await current.toggle(true),true)
  assert.deepEqual(await current.preference('get',['reader.saved.v1'],desk.data), [mark])
  await current.toggle(false)
  today.store.write({...today.store.read(),grants:[]})
  assert.throws(() => current.deskTarget('today'),/授权/)
})

test('摘录确认窗口打开后关联成员撤权，不再写入待引用清单', async t => {
  const { members } = setup(t,['desk','today','writing'])
  const desk = members.get('desk'), today = members.get('today'), writer = members.get('writing')
  await desk.start().toggle(true)
  const service = (member,confirm) => mod.exports.createPageServices({
    ...member.opts, collection: member.opts, directory:member.store.data, confirm,
    citations:join(member.opts.base,'shared-references'),
  })
  const reading = service(desk, async () => {
    today.store.write({...today.store.read(),grants:[]})
    return true
  })
  const writing = service(writer, async () => false)
  t.after(() => { reading.dispose(); writing.dispose() })
  assert.equal(await reading.call('reading.deskScope',[]),'shared')
  await assert.rejects(reading.call('reading.cite',[{
    id:'A', title:'临时资料', text:'这段应留在原项目', url:'/read/A',
  }]), /授权/)
  assert.deepEqual(await writing.call('writing.citations',[]),[])
})

test('staged, ungranted, changed and replaced project members invalidate access and must be rechecked', async t => {
  const { members, libraries } = setup(t)
  const desk = members.get('desk'), report = members.get('reports')
  const state = report.store.read()
  for (const change of [{staged:state.active},{paused:true},{grants:[]}]) {
    report.store.write({...state,...change})
    assert.equal(report.start(), undefined)
    assert.equal((await desk.start().session()).count,4)
    report.store.write(state)
  }
  const group = desk.start()
  await group.toggle(true)
  const original = await group.session()
  report.store.write({...state, grants:[]})
  assert.throws(original.check, /授权|目录/)
  await assert.rejects(group.preference('get',['reader.shelf.v1'],desk.data))
  assert.equal((await desk.start().session()).linked,false)
  report.store.write(state)
  renameSync(libraries.hci, libraries.hci+'-original')
  mkdirSync(libraries.hci)
  assert.throws(original.check, /授权|目录/)
  assert.equal((await desk.start().session()).linked,false)
})

test('a replacement directory cannot rejoin the shared desk on a stale individual approval', async t => {
  const { members, libraries } = setup(t, ['desk','reports','hci'])
  const hci = members.get('hci'), desk = members.get('desk')
  const initial = hci.store.read()
  const key = initial.grants[0]
  const binding = appBinding(hci.project)
  const stamp = mod.exports.prepareAppGrant(initial, key, binding.folders, hci.app)
  const granted = { ...initial, ...stamp.update(initial) }
  hci.store.write(granted)
  const original = desk.start()
  await original.toggle(true)
  assert.equal((await original.session()).count, 3)
  renameSync(libraries.hci, libraries.hci + '-previous')
  mkdirSync(libraries.hci)
  await assert.rejects(original.session(), /授权|目录/)
  assert.equal(hci.start(), undefined)
  const reduced = await desk.start().session()
  assert.equal(reduced.linked, false)
  assert.equal(reduced.count, 2)
  assert.deepEqual(reduced.pending, ['HCI'])
  const approval = mod.exports.prepareAppGrant(granted, key, binding.folders, hci.app)
  assert.equal(approval.changed, true)
  hci.store.write({ ...granted, ...approval.update(granted) })
  const restored = await desk.start().session()
  assert.equal(restored.count, 3)
  assert.equal(restored.linked, false)
  assert.equal(restored.previousGroup, true)
})

test('a duplicate, a forged guest or a late change during the confirmation never receives access', async t => {
  const { members, projects } = setup(t)
  const desk = members.get('desk'), report = members.get('reports')
  projects.push(report.project)
  assert.equal(desk.start(), undefined)
  projects.pop()
  desk.opts.confirm = async () => {
    report.store.write({...report.store.read(),paused:true})
    return true
  }
  await assert.rejects(desk.start().toggle(true),/授权|目录/)
  assert.equal((await desk.start().session()).linked,false)
  writeFileSync(join(desk.store.root,'releases',desk.app.revision,'client/App.tsx'),'export default function App() {return null}')
  assert.equal(desk.start(),undefined)
})

test('unsent drafts remain private even during first association and only submitted events travel', async t => {
  const { members } = setup(t)
  const first = members.get('desk'), second = members.get('reports')
  const personalKey = who => 'reader.participation.v1.' + who.sourceId
  const secret = { event_id:'draft-1', text:'尚未提交的草稿' }
  const submission = { event_id:'submitted-1', text:'已确认的提问' }
  const empty = { version:1, drafts:[], records:[] }
  await first.data.call('preferences.set',[personalKey(first),{...empty,drafts:[secret]}])
  const a = first.start()
  await a.toggle(true)
  const b = second.start()
  const get = (group,who) => group.preference('get',[personalKey(who)],who.data)
  assert.deepEqual(await get(b,second),empty)
  assert.deepEqual((await get(a,first)).drafts,[secret])
  await a.preference('set',[personalKey(first),{...empty, drafts:[{...secret,text:'修改中'}]}],first.data)
  assert.deepEqual(await get(b,second),empty)
  const committed = {...empty,records:[submission]}
  await a.preference('set',[personalKey(first),committed],first.data)
  assert.deepEqual(await get(b,second),committed)
  await a.toggle(false)
  assert.deepEqual(await get(a,first),empty)
  assert.equal(await b.preference('get',['reader.social.sources.v1.' + second.sourceId],second.data),null)
})

test('adding a new member requires confirmation and preserves the shared desk and imported event versions', async t => {
  const { members, requests } = setup(t)
  const desk = members.get('desk'), report = members.get('reports'), hci = members.get('hci')
  const previous = hci.store.read()
  hci.store.write({...previous,paused:true})
  const key = member => 'reader.decisions.v1.' + member.sourceId
  const old = {event:'original',id:'same-id',kind:'interest',version:1,at:'2026-05-01'}
  const updated = {...old,event:'second',version:2,at:'2026-05-02'}
  const latest = {...old,event:'third',kind:'pitch',at:'2026-05-03'}
  await desk.data.call('preferences.set',[key(desk),[old]])
  await report.data.call('preferences.set',[key(report),{version:1,records:[updated]}])
  await hci.data.call('preferences.set',[key(hci),{version:1,records:[latest]}])
  const group = desk.start()
  assert.deepEqual((await group.session()).pending,['HCI'])
  await group.toggle(true)
  assert.deepEqual((await group.preference('get',[key(desk)],desk.data)).records,[updated,old])
  const note = [{id:'a',title:'记录',url:'/read/a',note:'共用书桌的笔记'}]
  await group.preference('set',['reader.saved.v1',note],desk.data)
  hci.store.write(previous)
  const larger = hci.start()
  assert.equal((await larger.session()).linked,false)
  assert.equal((await larger.session()).previousGroup,true)
  assert.equal(await larger.preference('get',['reader.saved.v1'],hci.data),null)
  await larger.toggle(true)
  assert.equal(requests.length,2)
  assert.deepEqual(await larger.preference('get',['reader.saved.v1'],hci.data),note)
  assert.deepEqual((await larger.preference('get',[key(hci)],hci.data)).records,[latest,updated,old])
  await assert.rejects(group.preference('get',['reader.saved.v1'],desk.data))
})

test('an independently authorized questions folder can augment the atlas without adding a project', async t => {
  const { members, libraries, requests } = setup(t)
  const hci = members.get('hci')
  const site = libraries.hci + '-website'
  mkdirSync(join(site,'db'),{recursive:true})
  writeFileSync(join(site,'db','hci_questions.db'),'test')
  hci.project.space.folders.push({id:'extra-site',path:site,name:'website'})
  assert.equal(hci.start(),undefined)
  const state = hci.store.read()
  hci.store.write({...state, grants:[digest([appBinding(hci.project),state.active])]})
  const group = members.get('desk').start()
  assert.equal(await group.toggle(true),true)
  assert.ok(requests[0].detail.includes(site))
  assert.equal((await group.session()).folders.at(-1).path,site)
  assert.equal((await group.session()).count,5)
})

test('only the intended in-app destination and one opaque document and publication can cross a project boundary', () => {
  const { peerLink } = mod.exports
  const id = 'b'.repeat(64)
  assert.equal(peerLink('/writing').slug,'writing')
  assert.equal(peerLink('/writing?file='+id).documentId,id)
  assert.equal(peerLink('/writing?file='+id+'&post=pub-42').post,'pub-42')
  assert.equal(peerLink('/followers?post=pub-42').post,'pub-42')
  assert.equal(mod.exports.sourceDesk('/desk?view=saved&source=today'), 'today')
  for (const input of ['/desk?view=saved&source=../../project','/desk?view=links&source=today',
    '/desk?view=saved&source=today&other=1', '/desk?view=saved&source=untrusted-id', '/writing', null]) {
    assert.equal(mod.exports.sourceDesk(input),undefined)
  }
  for (const value of ['/writing?file='+id+'&post=X&post=Y', '/writing?file='+id+'&path=/tmp',
    '/followers?post=../x', '//followers?post=x', '/writing?file=bad','https://other.example/','/writing?project=other']) {
    assert.equal(peerLink(value),undefined,value)
  }
})
