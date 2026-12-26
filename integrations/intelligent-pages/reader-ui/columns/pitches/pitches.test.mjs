import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { reportQueries } from '../../../reader-service/reports.mjs'
import { linkQueries } from '../../../reader-service/links.mjs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { sha, today } from '../../../reader-service/library.mjs'
import { pitchQueries } from '../../../reader-service/columns/pitches.mjs'
import { encodeStructured } from '../../../reader-service/structured-wire.mjs'

function load() {
  const output = buildSync({
    bundle:true, platform:'node', format:'cjs', jsx:'automatic', write:false,
    loader:{'.css':'empty'}, external:['react','react/jsx-runtime','react-dom/server'],
    stdin:{loader:'tsx', resolveDir:fileURLToPath(new URL('.',import.meta.url)), contents: `
      import { renderToReadableStream } from 'react-dom/server'
      import Pitches from './index'
      import { PitchActions } from './PitchActions'
      import { ReaderHost, defaults } from '../../host'
      import { ReaderQueries, ReaderQueryContext } from '../../ui/runtime/client-query'
      import { ReaderNavigationContext } from '../../ui/runtime/client-router'
      export { readDraft } from './Preparation'
      export { LocalStore } from '../research/local-store'
      export { appendDecision, decisionSchema } from '../research/decision-controls'
      export * from './model'
      export { createCitations } from '../../../citations'
      export { verifyCitation } from '../../../writing-ui/writing/ui/verifyCitation'
      export async function render(call, path, item) {
        const url = new URL(path, 'https://reader.invalid')
        const cache = new ReaderQueries(call)
        const host = {call, sourceId:'fixture', patch(){}, notify(){}, settings:defaults}
        const nav = { url:path, pathname:url.pathname, search:url.search, hasOrigin:true,returnLabel:'返回选题库' }
        const html = await renderToReadableStream(
          <ReaderHost.Provider value={host}><ReaderQueryContext.Provider value={cache}>
            <ReaderNavigationContext.Provider value={nav}>
              {item ? <PitchActions item={item} /> : <Pitches url={url} />}
            </ReaderNavigationContext.Provider>
          </ReaderQueryContext.Provider></ReaderHost.Provider>)
        return (await new Response(html).text()).replaceAll('<!-- -->','')
      }
    `},
  })
  const mod = {exports:{}}
  Function('module','exports','require',output.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url))
  return mod.exports
}
const api = load()
const key = sha('可核实的内容')
const fingerprint = sha('题目')
const row = {
  title:'一条创新', id:'innovation-xyz', kind:'innovation', grp:'工作方式', day:'2026-01-01', lead:'导语',
  revision:'v1', fingerprint, excerpts:[{key,text:'可核实的内容',label:'引文'}],
  source:{opening:{action:'no',version:'v0',reason:''}, pitch:{action:'yes',version:'',reason:''}},
  packet:{counter:'来源反例'}, originals:[], leads:[], unresolved:0,
}
const note = {
  id:row.id, at:new Date().toISOString(), stamp:'v1', fingerprint,
  claim:'我的私人备忘',counter:'反例',gap:'',guest:'',next:'',selected:[key],
}

test('本机选题、撤销、创新三段反馈与阅读兴趣采用同一判断历史，按版本隔离', () => {
  let data = api.decisionSchema.parse(null)
  function choose(kind, action, version) {
    data = api.appendDecision(data,{kind,id:row.id,title:row.title,action,version,reason:'自己的判断',link:'/read/innovation-xyz'})
  }
  assert.equal(api.decisionState(row,[], 'pitch').chosen.action,'yes')
  assert.equal(api.decisionState(row,[], 'opening').older.action,'no')
  choose('pitch','no')
  choose('pitch','reset')
  choose('headline','known','v1')
  choose('opening','yes','v1')
  choose('proof','miss','v1')
  choose('interest','yes')
  assert.equal(api.decisionState(row,data.records,'pitch').chosen,undefined)
  assert.equal(api.decisionState(row,data.records,'proof').chosen.action,'miss')
  assert.equal(api.decisionState(row,data.records,'opening').chosen.action,'yes')
  assert.equal(api.decisionState(row,data.records,'interest').chosen.action,'yes')
  assert.equal(api.decisionState({...row,revision:'v2'},data.records,'headline').older.action,'known')
  assert.deepEqual(api.pitchOverlay(data.records,[note]),{local:[[row.id,'reset']],localPrep:[row.id]})
  assert.equal(JSON.stringify(api.pitchOverlay(data.records,[note])).includes('私人'),false)
})

test('本地备料仅更新本题，拒绝损坏记录、旧编辑和无授权来源，失败保留上个版本', async () => {
  const saved = new Map()
  let fail = false
  const call = async (method,key,value) => {
    if (method === 'get') return saved.get(key)
    assert.equal(method,'set')
    if (fail) throw Error('保存失败')
    saved.set(key,value)
  }
  const store = new api.LocalStore(call,'source-a',api.prepSchema)
  await store.reload()
  await store.update(data=>api.replacePrep(data,row.id,undefined,note))
  assert.deepEqual(saved.get('reader.pitches.v1.source-a').notes,[note])
  await store.update(data=>api.replacePrep(data,'other',undefined,{...note,id:'other'}))
  await assert.rejects(store.update(data=>api.replacePrep(data,row.id,'outdated',note)), /另一页面/)
  assert.equal(store.snapshot().data.notes.length,2)
  fail = true
  await assert.rejects(store.update(data=>api.replacePrep(data,row.id,note.stamp)),/保存失败/)
  assert.equal(store.snapshot().data.notes.length,2)
  fail = false
  await store.update(data=>api.replacePrep(data,row.id,note.stamp))
  assert.deepEqual(store.snapshot().data.notes.map(n=>n.id),['other'])
  const isolated = new api.LocalStore(call,'source-b',api.prepSchema)
  await isolated.reload()
  assert.equal(isolated.snapshot().data.notes.length,0)
  const unbound = new api.LocalStore(call,'',api.prepSchema)
  await unbound.reload()
  assert.equal(unbound.snapshot().ready,false)
  saved.set('reader.pitches.v1.source-b',{version:1,notes:[null]})
  await isolated.reload()
  assert.equal(isolated.snapshot().ready,false)
  await assert.rejects(isolated.update(data=>data),/备料格式异常/)
})

test('复制和导出带已选摘录与反例，原文变化后不复用旧选材', () => {
  const md = api.prepMarkdown(row,note)
  assert.match(md,/我的私人备忘/)
  assert.match(md,/来源反例/)
  assert.match(md,/可核实的内容/)
  assert.match(md,/\/read\/innovation-xyz/)
  const changed = api.prepMarkdown({...row,fingerprint:sha('更新')},note)
  assert.match(changed,/原文已更新/)
  assert.doesNotMatch(changed,/可核实的内容/)
  assert.deepEqual(api.notesFor({...row,excerpts:[]},note).selected,[])
})

test('传入写作前重新读取当前原文并经宿主确认，过时或捏造内容不能成为引用', async () => {
  let current = row, approved = true
  const sent = []
  const call = async (method,request) => {
    if (method === 'readerQuery') {
      assert.deepEqual(request,{method:'columnPitches.item',args:[row.id]})
      return {ok:true,wire:encodeStructured(current)}
    }
    assert.equal(method,'cite')
    sent.push(request)
    return approved
  }
  await api.sendExcerpt(call,row,row.excerpts[0])
  assert.equal(sent[0].text,'可核实的内容')
  assert.equal(sent[0].url,'/read/' + row.id)
  assert.doesNotMatch(JSON.stringify(sent[0]),/我的私人备忘|反例/)
  approved = false
  await assert.rejects(api.sendExcerpt(call,row,row.excerpts[0]),/未加入/)
  await assert.rejects(api.sendExcerpt(call,row,{key,text:note.claim}),/原文已变化/)
  current = {...row,fingerprint:sha('新稿')}
  await assert.rejects(api.sendExcerpt(call,row,row.excerpts[0]),/原文已变化/)
  current = null
  await assert.rejects(api.sendExcerpt(call,row,row.excerpts[0]),/原文已变化/)
  assert.equal(sent.length,2)
})

test('真实 React 选题列表、详情和无索引状态通过只读接口渲染', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE item (id TEXT PRIMARY KEY,kind TEXT,grp TEXT,title TEXT,lead TEXT,day TEXT,ord INTEGER,payload TEXT)')
  const add = db.prepare('INSERT INTO item VALUES(?,?,?,?,?,?,?,?)')
  add.run(row.id,row.kind,row.grp,row.title,row.lead,today(),1,JSON.stringify({revision:'v1',blocks:[{quote:'可核实的内容'}]}))
  for (let i=0;i<15;i++) add.run('topic-' + i,'topic','本周','主题 ' + i,'说明',today(),2,'{}')
  let source = db
  const handlers = pitchQueries({book:()=>source})
  const call = async (method,{method:query,args}) => {
    assert.equal(method,'readerQuery')
    return {ok:true,wire:encodeStructured(await handlers[query](...args))}
  }
  const listing = await api.render(call,'/pitches')
  for (const name of ['推荐给我','全部待选','已选中','素材准备','已写完','不写','值得写','本周','返回选题库',
    '查找关联','对照 HCI 研究','书桌收藏','创新侧写','每周选题','/read/innovation-xyz']) assert.ok(listing.includes(name),name)
  const pool = await api.render(call,'/pitches?state=pool&group=本周')
  assert.match(pool,/选题下一页/)
  assert.match(pool,/state=pool&amp;group=%E6%9C%AC%E5%91%A8&amp;page=2/)
  const article = await api.render(call,'/read/' + row.id,row)
  for (const name of ['这题值得讲吗','标题','开头','论证','答非所问','认得','开始备料','可核实的内容','送到写作','导出 Markdown','这类内容']) assert.ok(article.includes(name),name)
  assert.match(await api.render(call,'/pitches?state=prep'), /还没有备料/)
  source = null
  assert.match(await api.render(call,'/pitches'), /没有可用的阅读站索引/)
})

test('备料摘录经真实本地待引用服务确认，写作可重新核验，取消和个人意见不会入队', async t => {
  const tmp = mkdtempSync(fileURLToPath(new URL('.pitch-queue-',import.meta.url)))
  const db = new DatabaseSync(':memory:')
  t.after(() => { db.close(); rmSync(tmp,{recursive:true,force:true}) })
  db.exec('CREATE TABLE item (id TEXT PRIMARY KEY,kind TEXT,grp TEXT,title TEXT,lead TEXT,day TEXT,ord INTEGER,payload TEXT)')
  db.prepare('INSERT INTO item VALUES(?,?,?,?,?,?,?,?)')
    .run(row.id,row.kind,row.grp,row.title,row.lead,today(),1,JSON.stringify({revision:'v1',blocks:[{title:'观察',quote:'可核实的内容'}]}))
  const library = {book:()=>db}
  const methods = {...pitchQueries(library),...reportQueries(library),...linkQueries(library)}
  let accepted = false
  const prompts = []
  const citations = api.createCitations(tmp,{check(){},async confirm(title,body) {
    prompts.push({title,body})
    return accepted
  }})
  const call = async (method, request) => {
    if (method === 'cite') return citations('reading.cite',[request])
    assert.equal(method,'readerQuery')
    return {ok:true,wire:encodeStructured(await methods[request.method](...request.args))}
  }
  const pitch = methods['columnPitches.item'](row.id)
  const excerpt = pitch.excerpts.find(e=>e.text==='可核实的内容')
  await assert.rejects(api.sendExcerpt(call,pitch,excerpt),/已取消/)
  assert.deepEqual(await citations('writing.citations',[]),[])
  accepted = true
  await api.sendExcerpt(call,pitch,excerpt)
  await api.sendExcerpt(call,pitch,excerpt)
  const entries = await citations('writing.citations',[])
  assert.equal(entries.length,1)
  assert.equal(prompts.length,3)
  assert.ok(prompts.every(p=>p.body.includes(excerpt.text) && !p.body.includes(note.claim)))
  assert.equal(entries[0].recordId,pitch.id)
  assert.equal(entries[0].text,excerpt.text)
  assert.equal((await api.verifyCitation(entries[0],call)).id,pitch.id)
  db.prepare("UPDATE item SET payload='{}'").run()
  await assert.rejects(api.verifyCitation(entries[0],call), /未找到匹配/)
})

test('阅读中途查看原件可找回未保存手记，版本和资料来源不串联', () => {
  const draft = { draft:api.notesFor(row,note), stamp: note.stamp }
  const id = 'pitch-draft:source-a:' + row.fingerprint
  const selection = new Map([[id, JSON.stringify(draft)]])
  assert.deepEqual(api.readDraft(selection,id),draft)
  assert.equal(api.readDraft(selection,'pitch-draft:source-b:' + row.fingerprint),undefined)
  assert.equal(api.readDraft(selection,'pitch-draft:source-a:' + sha('新稿')),undefined)
  selection.set(id,'{')
  assert.equal(api.readDraft(selection,id),undefined)
})
