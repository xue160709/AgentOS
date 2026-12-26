import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { listFindings } from '../../../reader-service/columns/social-novelty.mjs'
import { socialRecord } from '../../../reader-service/columns/social-links.mjs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { buildSync } from 'esbuild'
import { Library, sha } from '../../../reader-service/library.mjs'
import { encodeStructured } from '../../../reader-service/structured-wire.mjs'
import { socialQueries } from '../../../reader-service/columns/social.mjs'

const built = buildSync({
  stdin: {
    loader:'tsx', resolveDir:fileURLToPath(new URL('.',import.meta.url)), contents:`
      import { renderToReadableStream } from 'react-dom/server'
      import Social from './index'
      export {createEmptyData, computeSeries, applyImportEntries} from "./analytics"
      export {parseCsvOrTsv, exportToCsv, combineFollowerFiles, exportFollowerFile} from "./csv"
      export {normalizeStoredData} from "./analytics"
      export {publishedRows} from "./PublicationPanel"
      export {dayDelta} from "../../../writing-ui/agentos/ui/links/feedback"
      export {sourceSchema,changeSource,sourceText,activeSources} from "./source-store"
      export {LocalStore} from "../research/local-store"
      import { ReaderHost, defaults } from '../../host'
      import { ReaderQueryContext, ReaderQueries } from '../../ui/runtime/client-query'
      import { ReaderNavigationContext } from '../../ui/runtime/client-router'
      export async function render(call, page, sharedDesk = false) {
        const url = new URL(page, 'https://reader.invalid')
        const host = { call, sharedDesk, settings: defaults, notify() {}, patch() {} }
        const nav = { selection:new Map(), search:url.search, url:page, pathname:url.pathname, hash:url.hash }
        const cache = new ReaderQueries(call)
        const stream = await renderToReadableStream(
          <ReaderHost.Provider value={host}>
            <ReaderNavigationContext.Provider value={nav}>
              <ReaderQueryContext.Provider value={cache}>
                <Social url={url}/>
              </ReaderQueryContext.Provider>
            </ReaderNavigationContext.Provider>
          </ReaderHost.Provider>
        )
        return (await new Response(stream).text()).replaceAll('<!-- -->', '')
      }
    `
  },
  bundle:true, platform:'node', jsx:'automatic', format:'cjs', write:false,
  loader:{'.css':'empty'}, external:['react','react/jsx-runtime','react-dom/server'],
})
const mod = {exports:{}}
Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url))
const {render} = mod.exports

function inLibrary(t, root) {
  if (!root) {
    root = mkdtempSync(join(realpathSync.native(tmpdir()),'reader-social-'))
    t.after(() => rmSync(root, { recursive:true, force:true }))
  }
  const call = async (method, request) => {
    assert.equal(method,'readerQuery')
    const library = new Library(root)
    const methods = socialQueries(library)
    try {
      const wires = []
      for (const {method, args=[]} of request.batch || [request]) {
        assert.ok(method.startsWith('columnSocial.') && Object.hasOwn(methods,method))
        wires.push(encodeStructured(await methods[method](...args)))
      }
      assert.ok(Buffer.byteLength(JSON.stringify(wires)) < 24 * 1024 * 1024)
      return request.batch ? {ok:true,wires} : {ok:true,wire:wires[0]}
    } finally {
      library.close()
    }
  }
  return {root, page: (url,sharedDesk) => render(call,url,sharedDesk)}
}

const pages = [
  '/attention','/attention?tab=weekly','/attention?tab=entities','/attention?view=sources','/attention?view=keywords',
  '/novelty','/novelty?mode=month','/followers','/discovery',
  ...['interview','voice','opinion','check'].map(kind=>'/library/'+kind),
]
test('social projects render empty native views without active content or web frames', async t => {
  const {page} = inLibrary(t)
  for (const url of pages) {
    const html = await page(url)
    assert.match(html,/[\u4e00-\u9fa5]/)
    assert.doesNotMatch(html,/<(?:iframe|webview|script)\b/i)
  }
})

test('local archive smoke through the React reader bridge', {skip:!process.env.SOCIAL_READER_ROOT}, async t => {
  const {page} = inLibrary(t,process.env.SOCIAL_READER_ROOT)
  for (const url of pages) {
    const html = await page(url)
    t.diagnostic(url + ' ' + html.length + ' chars')
    assert.match(html,/[\u4e00-\u9fa5]/)
    assert.doesNotMatch(html,/<(?:iframe|webview|script)\b/i)
  }
})

test('followers import, roundtrip and growth calculation preserve gaps and explicit zeroes', () => {
  const {createEmptyData, computeSeries, applyImportEntries, parseCsvOrTsv, exportToCsv} = mod.exports
  const input = [
    '日期,平台,粉丝总数',
    '2026-02-01,小红书,0',
    '2026-02-02,小红书,3',
    '2026-02-04,小红书,7',
    '2026-02-30,小红书,9',
    '2026-02-03,不存在,9',
  ].join('\n')
  const empty = createEmptyData()
  assert.equal(exportToCsv(empty,['xhs']).rowCount,0)
  const imported = parseCsvOrTsv(input,empty)
  assert.equal(imported.errors.length,2)
  const data = applyImportEntries(empty,imported.entries)
  assert.deepEqual(data.xhs,{'2026-02-01':0,'2026-02-02':3,'2026-02-04':7})
  const {points} = computeSeries(data,['xhs'],7)
  assert.deepEqual(points.slice(-4).map(row => row.dailyDelta), [null,3,null,null])
  const exported = exportToCsv(data,['xhs'])
  assert.deepEqual(applyImportEntries(empty,parseCsvOrTsv(exported.csv,empty).entries),data)
})

function put(root, name, value) {
  const path = join(root,name)
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,typeof value === 'string' ? value : JSON.stringify(value))
}

test('attention renders real source projections and opens scoped entity markdown only', async t => {
  const {root,page} = inLibrary(t)
  put(root,'runs/pipeline/attention/current.json',{
    selected:[{ref:'check',query:'关注核对',source_id:'feed'}],
    stats:{feed:{days:2,paths:['SENSITIVE_PATH']}},
  })
  put(root,'wiki/entities/persons/研究者/index.md','# 研究者\n\n#标签\n##### 次级内容\n\n<iframe src="hidden"></iframe>')
  put(root,'wiki/entities/persons/研究者/timeline.md','已有时间线')
  symlinkSync(join(root,'wiki/entities/persons/研究者'),join(root,'wiki/entities/persons/外链'))
  const front = await page('/attention')
  assert.match(front,/关注核对/)
  assert.doesNotMatch(front,/SENSITIVE_PATH/)
  const entities = await page('/attention?tab=entities')
  assert.doesNotMatch(entities,/外链/)
  const href = entities.match(/\/attention\/entity\/[a-f0-9]{64}/)?.[0]
  assert.ok(href)
  const entry = await page(href)
  assert.match(entry,/#标签/)
  assert.match(entry,/已有时间线/)
  assert.doesNotMatch(entry,/<iframe/)
})

test('findings show verified evidence only, reject private URLs and wrong issue dates', async t => {
  const {root,page} = inLibrary(t)
  const day = '2026-01-01'
  const text = '开头\n核对成功的文字\n'
  const hash = sha(text)
  const cid = '0123456789abcdef'
  const path = 'raw/bodies/'+day+'/'+cid+'-'+hash.slice(0,16)+'.md'
  put(root,path,text)
  const evidence = { cid,path,sha256:hash,line_start:2,quote:'核对成功的文字',url:'https://127.0.0.1/private-url' }
  const item = {title:'可追溯条目',topic_id:'check-topic',rel:'update',category:'view',evidence:[evidence]}
  const issue = {schema:1,status:'ok',date:day,items:[item]}
  const file = 'runs/novelty/daily/'+day+'.json'
  put(root,file,issue)
  const view = await page('/novelty')
  assert.match(view,/核对成功的文字/)
  assert.match(view,/进展更新/)
  assert.doesNotMatch(view,/private-url/)
  put(root,path,'内容改变')
  assert.doesNotMatch(await page('/novelty'),/核对成功的文字/)
  put(root,file,{...issue,date:'2026-02-01'})
  assert.doesNotMatch(await page('/novelty'),/可追溯条目/)
})

test('discovery projects only a matching question version and rejects gaps', async t => {
  const {root,page} = inLibrary(t)
  const dir = 'runs/discovery/future_intake/intakes/check-id/versions/'
  const record = {problem_id:'check-id',current_question:'问题详情核对',secret:'DO_NOT_EXPOSE'}
  put(root,dir+'00000001.json',{problem_id:'check-id',version:1,base_version:0,record})
  const view = await page('/discovery/check-id?v=1')
  assert.match(view,/问题详情核对/)
  assert.doesNotMatch(view,/DO_NOT_EXPOSE/)
  put(root,dir+'00000003.json',{problem_id:'check-id',version:3,base_version:2,record})
  assert.doesNotMatch(await page('/discovery/check-id?v=1'),/问题详情核对/)
})

test('local findings resolve each archived topic and verify its individual passages', {skip:!process.env.SOCIAL_READER_ROOT}, async t => {
  const archive = new Library(process.env.SOCIAL_READER_ROOT)
  t.after(() => archive.close())
  const issues = archive.entries('runs/novelty/daily').filter(e => /^\d{4}-\d{2}-\d{2}\.json$/.test(e.name))
  let topics = 0, passages = 0
  for (const issue of issues) {
    const raw = archive.json('runs/novelty/daily/' + issue.name)
    for (const item of raw.items) {
      const library = new Library(process.env.SOCIAL_READER_ROOT)
      try {
        const read = socialQueries(library)['columnSocial.novelty']
        const result = await read({day:raw.date,topic:item.topic_id})
        assert.ok(result.selected?.topic_id === item.topic_id)
        assert.equal(result.selected.evidence_verification.verified_count,item.evidence.length)
        topics++
        passages += item.evidence.length
      } finally { library.close() }
    }
  }
  t.diagnostic(issues.length + ' issues, ' + topics + ' topics, ' + passages + ' verified passages')
  assert.ok(topics > 0 && passages > 0)
})

test('manual migration and publication feedback use platform, date and published id strictly', () => {
  const {combineFollowerFiles,applyImportEntries,parseCsvOrTsv,createEmptyData,normalizeStoredData,publishedRows,dayDelta} = mod.exports
  const raw = [
    '日期,备注,粉丝总数,平台\n2026-02-01,样例,0,小红书',
    '平台\t日期\t粉丝总数\n小红书\t2026-02-02\t3',
    JSON.stringify({xhs:{'2026-02-04':9}}),
  ]
  const fresh = createEmptyData()
  const data = applyImportEntries(fresh,parseCsvOrTsv(combineFollowerFiles(raw),fresh).entries)
  assert.deepEqual(data.xhs,{'2026-02-01':0,'2026-02-02':3,'2026-02-04':9})
  assert.throws(()=>combineFollowerFiles([...raw,'平台,日期,粉丝总数\n小红书,2026-02-30,30']))
  assert.throws(()=>normalizeStoredData({xhs:{'2026-02-01':-1}}))
  assert.throws(()=>normalizeStoredData({bogus:{}}))
  const live={state:'published',platform:'xhs',id:'发布-a',doc:{id:'a.md',name:'稿件'},sources:[],day:'2026-02-02'}
  const posts=[live,{...live,id:'b',day:'2026-02-04'},{...live,id:'c',state:'pushed'},{...live,id:'d',state:'draft'},
    {...live,id:'e',day:'2026-02-31'},{...live,id:'f',platform:'website'}]
  assert.deepEqual(publishedRows(posts,['xhs'],'','').map(p=>p.id),['b','发布-a'])
  assert.deepEqual(publishedRows(posts,['xhs'],'','2026-02-02'),[live])
  assert.deepEqual(publishedRows(posts,['xhs'],'c',''),[])
  assert.deepEqual(publishedRows(posts,['xhs'],'f','').map(p=>p.id),['f'])
  assert.equal(dayDelta(data,live),3)
  assert.equal(dayDelta(data,posts[1]),null)
  assert.equal(dayDelta(data,posts[2]),null)
  assert.equal(dayDelta(data,posts[5]),null)
})

test('local source history checks stale input, restores originals and stops before corrupt writes', async () => {
  const {sourceSchema,changeSource,sourceText,activeSources,LocalStore}=mod.exports
  const raw=new Map(), writes=[]
  let fail=false
  const call = async (method,k,v)=>{
    if (method==='get') return raw.get(k)??null
    assert.equal(method,'set')
    if (fail) return {ok:false,error:'模拟保存失败'}
    writes.push(k)
    raw.set(k,structuredClone(v))
    return {ok:true}
  }
  const a=new LocalStore(call,'a',sourceSchema)
  const b=new LocalStore(call,'b',sourceSchema)
  await a.reload()
  await b.reload()
  const row={id:'local-sample1',format:'url',text:'https://news.example.org',label:'例',mode:'once',enabled:true}
  const changed=await a.update(d=>changeSource(d,row,''))
  assert.equal(activeSources(changed).get(row.id).text,'https://news.example.org/')
  assert.equal(b.snapshot().data.entries.length,0)
  await assert.rejects(a.update(d=>changeSource(d,row,'')),/别处修改/)
  await assert.rejects(a.update(d=>changeSource(d,{...row,id:'local-sample2'},'')),/已有/)
  const prev=changed.entries[0].event
  fail=true
  await assert.rejects(a.update(d=>changeSource(d,{...row,enabled:false},prev)),/保存失败/)
  assert.equal(a.snapshot().data.entries.length,1)
  fail=false
  const paused=await a.update(d=>changeSource(d,{...row,enabled:false},prev,'暂缓'))
  assert.equal(activeSources(paused).get(row.id).enabled,false)
  const reset=await a.update(d=>changeSource(d,row,paused.entries.at(-1).event,'',true))
  assert.equal(activeSources(reset).size,0)
  assert.equal(reset.entries.length,3)
  raw.set(sourceSchema.prefix+'a',{version:1,entries:[{...reset.entries[0],previous:'missing'}]})
  await assert.rejects(a.update(d=>changeSource(d,row,'')),/停止写入/)
  await a.reload()
  assert.equal(a.snapshot().ready,false)
  assert.deepEqual(writes,Array(3).fill(sourceSchema.prefix+'a'))
  for(const url of ['https://127.0.0.1','http://localhost','https://user:pass@domain.example.org','file:///system','https://domain.example.org?token=secret']) {
    assert.throws(()=>sourceText('rss',url))
  }
  assert.throws(()=>sourceText('subreddit','r/topic'))
  assert.throws(()=>sourceText('web','--option'))
  assert.throws(()=>sourceText('arxiv','cs.AI'))
  assert.equal(sourceText('arxiv','cat:cs.AI OR cat:cs.HC'),'cat:cs.AI OR cat:cs.HC')
})

test('registered sources enforce channel boundaries, duplicate checks and changed identities', async t=>{
  const {root,page}=inLibrary(t)
  const library=new Library(root)
  t.after(()=>library.close())
  const reads=socialQueries(library)
  const row={id:'feed',url:'https://news.example.org/feed.xml',status:'active',category:'研究'}
  put(root,'keywords/rss_sources.json',{sources:[row,{...row,id:'x',url:'http://127.0.0.1/private'}]})
  put(root,'keywords/arxiv_queries.json',{status:'active',queries:[{category:'cat:cs.HC'}]})
  const rss=await reads['columnSocial.attention']({view:'sources'})
  const key=rss.rss.items[0].configId
  assert.match(key,/^cfg-[a-f0-9]{24}$/)
  const check=reads['columnSocial.attention.sourceCheck']
  assert.equal((await check({format:'rss',id:'local-test01',text:row.url})).duplicate,true)
  assert.deepEqual(await check({format:'rss',id:key,text:row.url}),{duplicate:false,stale:false})
  const keys=await reads['columnSocial.attention']({view:'keywords'})
  assert.equal(keys.keywords.items[0].format,'arxiv')
  assert.match(await page('/attention?view=keywords'),/cat:cs.HC/)
  assert.doesNotMatch(await page('/attention?view=sources'),/127\.0\.0\.1/)
  put(root,'keywords/rss_sources.json',{sources:[{...row,category:'已更名'}]})
  assert.equal((await check({format:'rss',id:key,text:row.url})).stale,true)
})

test('discovery subsections read registered entries and preserve exact filters, pages and dissent',async t=>{
  const {root,page}=inLibrary(t)
  const filename=join(root,'learningOS/personal/weread/阅读站.sqlite')
  mkdirSync(dirname(filename),{recursive:true})
  const db=new DatabaseSync(filename)
  try {
    db.exec('CREATE TABLE item(id TEXT,kind TEXT,grp TEXT,day TEXT,title TEXT,lead TEXT,search TEXT,payload TEXT,ord INTEGER)')
    const insert=db.prepare('INSERT INTO item VALUES(?,?,?,?,?,?,?,?,?)')
    for (const kind of ['interview','voice','opinion','check']) for (let i=1;i<=26;i++)
      insert.run(kind+'-'+i,kind,i%2?'组甲':'组乙','2026-02-01',kind+'条目'+i,'检索摘要','测试关键词',
        i===26?'malformed':JSON.stringify({votes:[3,i===2?1:0,2]}),i)
  } finally {db.close()}
  const library=new Library(root)
  t.after(()=>library.close())
  const read=socialQueries(library)['columnSocial.library']
  for(const kind of ['interview','voice','opinion','check']) {
    const view=await page('/library/'+kind+'?group=组乙&day=2026-02-01&q=关键词')
    assert.match(view,new RegExp(kind+'条目2'))
    assert.doesNotMatch(view,new RegExp(kind+'条目1<'))
    assert.equal(read(kind,{page:2}).rows.length,2)
    assert.equal(read(kind,{q:"' OR true --"}).count,0)
    assert.equal(read(kind,{day:'2026-02-31'}).invalidDate,true)
  }
  const dissent=read('voice',{facet:'opposed'})
  assert.equal(dissent.count,1)
  assert.equal(dissent.rows[0].id,'voice-2')
  assert.throws(()=>read('../raw'),/unsupported/)
})

test('CSV downloads require host confirmation and contain only verified snapshot fields',async()=>{
  const {exportFollowerFile,createEmptyData}=mod.exports
  const data=createEmptyData()
  data.xhs['2026-02-02']=3
  data.xhs['2026-02-01']=0
  data.bilibili['2026-02-01']=42
  const requests=[]
  const host=async(method,request)=>{assert.equal(method,'exportCsv');requests.push(request);return true}
  assert.equal((await exportFollowerFile(host,'粉丝模板',data,['xhs'])).status,'saved')
  assert.equal((await exportFollowerFile(host,'粉丝记录',data,['xhs'])).rowCount,2)
  assert.deepEqual(requests,[
    {title:'粉丝模板',text:'日期,平台,粉丝总数\n,B站,\n,小红书,\n,抖音,\n,视频号,\n,公众号,\n,YouTube,\n'},
    {title:'粉丝记录',text:'日期,平台,粉丝总数\n2026-02-01,xhs,0\n2026-02-02,xhs,3\n'},
  ])
  assert.equal((await exportFollowerFile(async()=>false,'粉丝记录',data,['xhs'])).status,'canceled')
  assert.equal((await exportFollowerFile(host,'粉丝记录',createEmptyData(),['xhs'])).status,'empty')
  await assert.rejects(exportFollowerFile(async()=>({ok:false,error:'只读'}),'粉丝模板',data,['xhs']),/只读/)
  await assert.rejects(exportFollowerFile(async()=>undefined,'粉丝模板',data,['xhs']),/未收到导出回执/)
  await assert.rejects(exportFollowerFile(host,'粉丝记录',data,['=FORMULA()']))
  await assert.rejects(exportFollowerFile(host,'粉丝记录',{xhs:{'=FORMULA()':2}},['xhs']))
  await assert.rejects(exportFollowerFile(host,'粉丝记录',{xhs:{'2026-02-02':'-2+2'}},['xhs']))
  assert.equal(requests.length,2)
})

test('shared desk labels distinguish project-only source edits and snapshots from shared decisions',async t=>{
  const {page}=inLibrary(t)
  assert.match(await page('/attention'),/跟踪决定仅存于本项目/)
  assert.match(await page('/attention',true),/已关联的项目可查看跟踪决定。来源调整仅存于本项目/)
  const followers=await page('/followers',true)
  assert.match(followers,/粉丝快照仅存于本项目。已关联项目可查看共享书桌中的发布登记/)
  for (const label of ['复制模板','复制 CSV','下载粉丝模板','导出粉丝记录']) assert.ok(followers.includes(label))
})

test('weekly preview never replenishes a reviewed slot, standby and past decisions stay accessible',async t=>{
  const {root,page}=inLibrary(t)
  const rows=Array.from({length:12},(_,i)=>({query:'词项'+i,source_id:'term-'+i,kind:'topic',score:12-i}))
  put(root,'runs/pipeline/attention/weekly/2026-W03.json',rows)
  put(root,'runs/pipeline/attention/current.json',{paused:['term-0'],standby:[rows[1]],stats:{'term-0':{days:7}}})
  const library=new Library(root)
  t.after(()=>library.close())
  const read=socialQueries(library)['columnSocial.attention']
  const options={tab:'weekly',local:[['term-0','no',new Date().toISOString()]]}
  const before=await read({tab:'weekly'})
  assert.equal(before.weekly.items[0].advice,'替换')
  assert.equal(before.weekly.items.length,8)
  const after=await read(options)
  assert.equal(after.weekly.items.length,7)
  assert.equal(after.weekly.reviewedThisWeek,1)
  assert.deepEqual(after.weekly.items.map(r=>r.decisionId),before.weekly.items.slice(1).map(r=>r.decisionId))
  assert.equal((await read({...options,state:'all'})).weekly.items.length,12)
  assert.equal((await read({...options,state:'reviewed'})).weekly.items[0].decisionId,'term-0')
  assert.match(await page('/attention?bucket=standby'),/词项1/)
})

test('entity origination binds a registered path, judgment version, source record and original digest',async t=>{
  const {root,page}=inLibrary(t)
  const base='wiki/entities/persons/样本/'
  const day='2026-01-03',record='b'.repeat(64),original='已核实的采集文本'
  const path='raw/bodies/'+day+'/'+record.slice(0,16)+'-'+sha(original).slice(0,16)+'.md'
  const wiki='wiki/sources/2026/01/03/sample.md'
  put(root,base+'index.md','---\naliases: ["别名A"]\nsources:\n  - id: quote\n    resource: '+wiki+'\n---\n# 样本\n说明[^quote]')
  put(root,base+'sources.md','- '+day+' ｜ [合成来源]('+wiki+') ｜ 用途 <!-- k:'+record+' -->')
  put(root,base+'fetch.json',{fetch:true})
  put(root,wiki,'---\ntitle: 档案来源\nx_agentos:\n  record_id: '+record+'\n  url: https://127.0.0.1/no\nsources:\n  - id: raw\n    resource: '+path+'\n---\n登记材料')
  put(root,path,original)
  put(root,'runs/pipeline/attention/current.json',{selected:[{source_id:'person-1',kind:'person',origin:'persons/样本',why:'回查依据',ref:'claim-a',version:2}]})
  const library=new Library(root)
  t.after(()=>library.close())
  const queries=socialQueries(library)
  const info=await queries['columnSocial.attention']({tab:'entities'})
  const id=info.entities.items[0].decisionId
  const read=queries['columnSocial.attention.entity']
  const result=await read({id})
  assert.equal(result.entity.sourceCount,1)
  assert.equal(result.entity.tracked,true)
  assert.equal(result.entity.judgment,'/research/judgment-claim-a?v=2')
  const resolved=await socialRecord(library,{space:'entity',id})
  assert.equal(resolved.entry.row.judgment,result.entity.judgment)
  assert.equal(resolved.entry.refs.length,0)
  const source=result.entity.panels.flatMap(p=>p.entries)[0].key
  const detail=await read({id,source})
  assert.equal(detail.entity.source.body,'登记材料')
  assert.ok(!detail.entity.source.url)
  assert.equal((await read({id,source,original:'1'})).entity.source.body,original)
  const personal=await page('/attention/entity/'+id+'?source='+source+'&original=1')
  assert.match(personal,/已核实的采集文本/)
  assert.doesNotMatch(personal,/127\.0\.0\.1|raw\/bodies/)
  assert.equal((await read({id,source:path})).found,false)
  assert.equal((await read({id,section:'../outside'})).found,false)
  put(root,path,'外部变化')
  assert.equal((await read({id,source,original:'1'})).found,false)
  put(root,wiki,'---\nx_agentos:\n  record_id: '+'c'.repeat(64)+'\n---\n错误登记')
  assert.equal((await read({id,source})).found,false)
})

test('finding joins use exact day and verified evidence only, invalid or moved references do not bind',async t=>{
  const {root}=inLibrary(t)
  const day='2026-01-01',id='known-topic',text='第一行\n对应的原文\n'
  const hash=sha(text),cid='0123456789abcdef'
  const path='raw/bodies/'+day+'/'+cid+'-'+hash.slice(0,16)+'.md'
  put(root,path,text)
  const row={title:'核验主题',topic_id:id,category:'view',rel:'update',evidence:[{cid,path,sha256:hash,line_start:2,quote:'对应的原文'}]}
  const issue={schema:1,status:'ok',date:day,items:[row]}
  put(root,'runs/novelty/daily/'+day+'.json',issue)
  put(root,'runs/novelty/daily/2026-01-02.json',{...issue,date:'2026-01-02',items:[row,row]})
  const library=new Library(root)
  t.after(()=>library.close())
  const read=socialQueries(library)['columnSocial.novelty']
  const all=await listFindings(library)
  assert.equal(all.length,1)
  assert.deepEqual(all[0].refs,[{path,sha256:hash}])
  const {entry}=await socialRecord(library,{space:'finding',day,id})
  assert.equal(entry.pin.day,day)
  assert.equal(entry.refs.length,1)
  const selected=await read({day,topic:id})
  assert.doesNotMatch(JSON.stringify(selected),/raw\/bodies/)
  for (const invalid of ['2026-01-02','2026-01-03','2026-02-31','2099-05-01']) {
    assert.equal((await read({day:invalid,topic:id})).selected,null)
    assert.equal((await socialRecord(library,{space:'finding',id,day:invalid})).status,'missing')
  }
  const month=await read({day,mode:'month',category:'view'})
  assert.equal(month.monthView.groups.length,1)
  assert.equal(month.monthView.corruptDates.length,1)
  put(root,path,'替换后的内容')
  assert.equal((await socialRecord(library,entry.pin)).status,'changed')
  assert.deepEqual((await listFindings(library))[0].refs,[])
})

test('registered intake requires a valid handoff chain even when a title is readable',async t=>{
  const {root,page}=inLibrary(t)
  const id='problem-a'
  const record={problem_id:id,current_question:'缺少交接的标题',handoff_id:'missing'}
  put(root,'runs/discovery/future_intake/intakes/'+id+'/versions/00000001.json',
    {schema_version:1,problem_id:id,version:1,base_version:0,saved_at:'2026-02-01T00:00:00Z',record})
  assert.doesNotMatch(await page('/discovery/'+id+'?v=1'),/缺少交接的标题/)
  const library=new Library(root)
  t.after(()=>library.close())
  assert.equal((await socialRecord(library,{space:'discovery',id,version:1})).status,'missing')
})

test('local archive resolves registered entities and discovery records through the same pinned identities', {skip:!process.env.SOCIAL_READER_ROOT}, async t=>{
  const root=process.env.SOCIAL_READER_ROOT
  const {page}=inLibrary(t,root)
  const library=new Library(root)
  t.after(()=>library.close())
  const methods=socialQueries(library)
  const entries=await listFindings(library)
  assert.ok(entries.length)
  for(const entry of entries) {
    assert.equal(entry.refs.length,entry.row.evidenceSummary.verified)
    assert.ok(entry.refs.every(ref=>/^[a-f0-9]{64}$/.test(ref.sha256)))
  }
  const active=await methods['columnSocial.attention']({tab:'focus'})
  const identity=active.focus.items.find(row=>row.entityId && row.version)
  if(identity) {
    const record=await socialRecord(library,{space:'entity',id:identity.decisionId})
    assert.equal(record.status,'ok')
    assert.ok(/^\/research\/judgment-[a-z0-9-]+\?v=\d+$/.test(record.entry.row.judgment))
    assert.ok((await page('/attention/entity/'+identity.decisionId)).includes('查看关联判断'))
  }
  const directory=await methods['columnSocial.attention']({tab:'entities',pageSize:12})
  let sourceCount=0, readable=0, originals=0
  for(const ref of directory.entities.items.slice(0,3)) {
    const detail=await methods['columnSocial.attention.entity']({id:ref.decisionId})
    if(!detail.found) continue
    sourceCount+=detail.entity.sourceCount
    const source=detail.entity.panels.flatMap(panel=>panel.entries).find(row=>row.available)
    if (!source) continue
    const choice={id:ref.id,source:source.key}
    const result=await methods['columnSocial.attention.entity'](choice)
    if (result.found) readable++
    if (result.entity?.source?.hasOriginal) {
      const original=await methods['columnSocial.attention.entity']({...choice,original:'1'})
      assert.ok(original.entity?.source?.original && original.entity.source.body.length)
      originals++
    }
  }
  const issues=await methods['columnSocial.problems']()
  let checked=0
  for(const item of issues.items.filter(r=>r.valid).slice(0,3)) {
    const pin={space:'discovery',id:item.problem_id,version:item.latest_version}
    const resolved=await socialRecord(library,pin)
    assert.equal(resolved.status,'ok')
    const markup=await page('/discovery/'+pin.id+'?v='+pin.version)
    assert.ok(markup.includes('主动问题回查'))
    checked+=resolved.entry.refs.length
  }
  const counts=[]
  for(const kind of ['interview','voice','opinion','check']) {
    const result=methods['columnSocial.library'](kind)
    assert.ok(result.available && result.rows.length)
    counts.push(kind+' '+result.count)
  }
  t.diagnostic('First three dossiers: '+sourceCount+' listed, '+readable+' source pages sampled, '+originals+' verified originals. '+checked+' intake references. '+counts.join(', '))
})

test('legacy external-only dossiers distinguish cited public references from profiles and search logs',async t=>{
  const {root,page}=inLibrary(t)
  const home='wiki/entities/products/档案/'
  put(root,home+'index.md','# 档案\nhttps://profile.example.org')
  put(root,home+'timeline.md','## 公开时间线\n来源：https://news.example.org/changelog\n来源：http://127.0.0.1/private')
  put(root,home+'references/notes.md','- [补充材料](https://docs.example.org/page)')
  put(root,home+'references/search-old.md','来源：https://secret.example.org/search')
  const library=new Library(root)
  t.after(()=>library.close())
  const queries=socialQueries(library)
  const first=(await queries['columnSocial.attention']({view:'directory'})).entities.items[0]
  assert.equal(first.externalOnly,true)
  assert.equal(first.sourceCount,2)
  const directory=await page('/attention?view=directory')
  assert.match(directory,/档案外链 · 2/)
  const sources=await page('/attention/entity/'+first.id+'?section=sources')
  assert.match(sources,/https:\/\/news.example.org\/changelog/)
  assert.match(sources,/https:\/\/docs.example.org\/page/)
  assert.doesNotMatch(sources,/127\.0\.0\.1|secret\.example|profile\.example/)
})
