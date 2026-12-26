import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { sha } from '../reader-service/library.mjs'
import { encodeStructured } from '../reader-service/structured-wire.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
const bundle=buildSync({
  stdin:{resolveDir:root,loader:'tsx',contents: `
    import {renderToReadableStream} from 'react-dom/server'
    import {ReaderQueries, ReaderQueryContext} from './ui/runtime/client-query'
    import {ReaderHost,defaults} from './host'
    import {ReaderNavigationContext} from './ui/runtime/client-router'
    import SourceView, {BoundSourceLinks} from './ui/views/SourceView'
    import OriginalView from './ui/views/OriginalView'
    import StatusView from './ui/views/StatusView'
    export * from './ui/components/status/audit'
    export async function render(call,page) {
      const url = new URL(page,'https://reader.invalid')
      const nav = {pathname:url.pathname,hash:url.hash,search:url.search,returnLabel:'回到来源'}
      const host = {call,settings:defaults,notify(){},patch(){},sourceId:'f1'}
      const params={id:url.pathname.split('/')[2]},searchParams=Object.fromEntries(url.searchParams)
      const View=url.pathname==='/status'?StatusView:url.pathname.startsWith('/original/')?OriginalView:SourceView
      const ui = url.pathname.startsWith('/links/')?<BoundSourceLinks id={params.id}/>:<View params={params} searchParams={searchParams}/>
      const stream=await renderToReadableStream(<ReaderHost.Provider value={host}>
        <ReaderNavigationContext.Provider value={nav}><ReaderQueryContext.Provider value={new ReaderQueries(call)}>
          {ui}
        </ReaderQueryContext.Provider></ReaderNavigationContext.Provider>
      </ReaderHost.Provider>,{onError(){}})
      return (await new Response(stream).text()).replaceAll('<!-- -->','')
    }
  `},
  platform:'node',bundle:true,jsx:'automatic',format:'cjs',write:false,loader:{'.css':'empty'},
  external:['react','react/jsx-runtime','react-dom/server'],
})
const module={exports:{}}
Function('module','exports','require',bundle.outputFiles[0].text)(module,module.exports,createRequire(import.meta.url))
const {render,readReviews,saveReview,auditId,auditKey,twoWeekRate}=module.exports
const week='2026-W51',id=sha('packet'),fact=sha('fact'),key=sha('bound').slice(0,16)
const item = {id:fact,statement:'如何判断一条事实？',issues:[],groups:['random'],status:'unchecked',
  conditions:[],limitations:[],review:null,count:1,lane:'wiki'}
const packet={id,week,preview:false,status:'complete',missing:[],population:20,notes:[],rows:[item]}
const audit={weeks:[{week,preview:false}],packet,comparison:[],error:''}
const detail={verified:1,total:1,allowed:['pass','error','insufficient'],fingerprint:sha('version'),sources:[
  {line:2,endLine:3,excerpt:'用于核对的片段',path:'raw/bodies/正文.md',sha256:sha('file')},
]}

function callWith(values) {
  return async (method,request) => {
    assert.equal(method,'readerQuery')
    function query(q) {
      assert.ok(Object.hasOwn(values,q.method),'未预期的读取 '+q.method)
      return encodeStructured(values[q.method])
    }
    return request.batch ? {ok:true,wires:request.batch.map(query)} : {ok:true,wire:query(request)}
  }
}
test('收录与更新展示真实入口、交付四态、抽查与问题，缺库不冒充已收录', async()=>{
  const values={
    'data.stats':{generated:'2026-12-21T08:50:59+08:00',items:3000,relations:401,integrity:{thread_links:3,cards:{snapshot:2},originals:{body:4}},
      counts:{topic:3,report:55,case:1,innovation:2},feeds:{case:'2026-12-21'},delivery_health:{
        latest_date:'2026-12-21',overall_state:'partial',sources:[{label:'情报日报',key:'brief',date:'2026-12-21',state:'confirmed_empty'}]}},
    'columnStatus.innovation':{day:'2026-12-20',calls:4,state:'failed',inputs:50},
    'columnStatus.audit':audit,'columnStatus.fact':detail,'columnSocial.problems':{items:[{valid:true,problem_id:'p-1',current_question:'主动问题'}]},
  }
  const html=await render(callWith(values),'/status?week='+week+'&fact='+fact+'#fact-'+fact)
  for (const text of ['3,000','运行日历','核对采集设置','有结果','确认无结果','编选失败','2026-W51','每周事实抽查',
    '用于核对的片段','第 2–3 行','/discovery/p-1','/library/innovation','/library/report','/research?view=methods&amp;day=2026-12-21']) {
    assert.ok(html.includes(text),text)
  }
  const empty=await render(callWith({...values,'data.stats':{localOnly:true},'columnStatus.audit':{packet:null,weeks:[],comparison:[]}}),'/status')
  assert.match(empty,/没有可用的阅读索引/)
  assert.match(empty,/查看本地原稿/)
  assert.doesNotMatch(empty,/本版引用核对记录|共 0 条阅读记录/)
})

test('核对页拒绝重复选择与外来参数，变动时隐藏内容，原件页可返回同源记录', async()=>{
  const source={key,path:'wiki/sources/材料.md',date:'2026-12-20',title:'登记标题',sha256:sha('1'),expected:sha('1'),content:'背景\n定位到这里。\n',quote:'定位到这里。',status:'verified'}
  const call=callWith({'columnStatus.boundSource':source,'columnStatus.sources':[source]})
  const html=await render(call,'/read/topic-1/source?k='+key)
  assert.match(html,/<mark id="cited-quote">定位到这里。<\/mark>/)
  assert.match(html,/查看文件位置与指纹/)
  assert.ok((await render(call,'/links/topic-1')).includes('/read/topic-1/source?k='+key))
  for(const suffix of ['&k='+key,'&path=filename','0']) {
    const rejected=await render(callWith({}),'/read/topic-1/source?k='+key+suffix)
    assert.match(rejected,/无法核对这份原件/)
  }
  const changed=await render(callWith({'columnStatus.boundSource':{...source,status:'drifted',reason:'版本变化'}}),'/read/topic-1/source?k='+key)
  assert.doesNotMatch(changed,/定位到这里。/)
  assert.match(changed,/版本变化/)
  const original=await render(callWith({'data.originalDocument':{entry:source,body:source.content,hasTopic:true,ranges:[],
    siblings:[{id:'other',title:'同一来源的材料',day:'2026-12-21',kind:'case'}]}}),'/original/topic-1?n=0')
  assert.match(original,/谁还用过这份原件/)
  assert.match(original,/同一来源的材料/)
  assert.match(original,/不能算作独立佐证/)
  assert.match(original,/href="\/read\/other"/)
  const missing=await render(callWith({'data.originalDocument':null}),'/original/topic-1?n=0')
  assert.match(missing,/已隐藏正文/)
  assert.match(missing,/重新核对/)
})

test('复核按来源、周、包和事实隔离，保存重新核验，拒绝并发覆盖、证据漂移和换页回包，支持修改与撤销',async()=>{
  const store=new Map(), writes=[]
  let current=detail
  const call=async(method,key,value)=>{
    if(method==='get') return store.get(key)
    if(method==='set') {writes.push(key);store.set(key,value);return {ok:true}}
    assert.equal(method,'readerQuery')
    assert.deepEqual(key.args,[week,id,fact])
    return {ok:true,wire:encodeStructured(current)}
  }
  const available=()=>true
  const submit=(verdict,reason='',previous,alive=available)=>saveReview(call,'f1',packet,fact,detail,previous,
    verdict?{verdict,reason}:null,alive)
  await assert.rejects(submit('error'),/填写原因/)
  await assert.rejects(submit('pass','',undefined,()=>false),/不可编辑/)
  const first=await submit('pass')
  const record=first[auditId(packet,fact)]
  assert.equal(record.verdict,'pass')
  assert.deepEqual(await readReviews(call,'f2'),{})
  assert.deepEqual(writes,['reader.audit.v1.f1'])
  await assert.rejects(submit('error','其他修改'),/已有变化/)
  current={...detail,fingerprint:sha('replacement')}
  await assert.rejects(submit('error','文件变动',record),/原件已变化/)
  current=detail
  let i=0
  await assert.rejects(submit('error','旧页面提交',record,()=>++i===1),/页面已切换/)
  assert.equal(writes.length,1)
  const second=await submit('error','证据有误',record)
  assert.equal(second[auditId(packet,fact)].verdict,'error')
  assert.deepEqual(await submit(null,'',second[auditId(packet,fact)]),{})
  store.set(auditKey('f1'),{version:2,records:{}})
  await assert.rejects(submit('pass'),/格式异常/)
  assert.equal(writes.length,3)
})

test('错误率只计算连续两期均有判定的随机样本，证据不足不计入分母',()=>{
  const other={id:sha('other'),week:'2026-W50',rows:[{id:fact,review:'pass'}]}
  const one={id,week,rows:[{id:fact,review:'insufficient'},{id:sha('included'),review:'error'}]}
  assert.match(twoWeekRate([one,other],{}),/50.0%/)
  assert.doesNotMatch(twoWeekRate([{...one,rows:[]},other],{}),/%/)
  assert.doesNotMatch(twoWeekRate([one],{}),/%/)
})
