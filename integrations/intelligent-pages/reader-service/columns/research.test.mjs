import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { verifyEvidenceRef } from './research-evidence.mjs'
import assert from 'node:assert/strict'
import { realpathSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Library, sha } from '../library.mjs'
import { researchColumnQueries } from './research.mjs'

const day = '2025-02-03'
const question = 'q-20250203-1'
function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'research-columns-'))
  const library = new Library(root)
  t.after(() => { library.close(); rmSync(root, { recursive: true, force: true }) })
  const put = (name, value) => {
    const file = join(root, name)
    mkdirSync(dirname(file), { recursive:true })
    const bytes = typeof value === 'string' ? value : JSON.stringify(value)
    writeFileSync(file, bytes)
    return sha(bytes)
  }
  const handlers = researchColumnQueries(library)
  return { root, library, put, query: (method,...args) => handlers['columnResearch.' + method](...args) }
}

test('questions and suggestions use projected records, exclude private data and reject invalid routes', t => {
  const {put,query} = fixture(t)
  const record = { id:question, question:'测试问题', since:day, status:'open', query:'hidden search',
    events:[{at:day+'T11:00:00Z', note:'进展', evidence:['hidden source']}] }
  put('cortexOS/pending/'+question+'.json',record)
  put('cortexOS/pending/q-20250203-2.json',{ ...record,id:'q-20250203-2',private:true })
  assert.equal(query('list','questions',{ day, q:'测试' }).total,1)
  assert.equal(query('suggestions')[0].href,'/research/'+question)
  const detail = query('detail',question)
  assert.equal(detail.events[0].text,'进展')
  assert.doesNotMatch(JSON.stringify(detail),/hidden/)
  assert.equal(query('detail','q-20250203-2'),null)
  assert.equal(query('detail','mission-../other'),null)
  assert.equal(query('detail','judgment-../other'),null)
})

test('board and today require the same valid publication receipt and complete snapshot', t => {
  const {put,query} = fixture(t)
  const dir = 'runs/pipeline/'+day+'/research/'
  const board = dir+'board.json'
  const digest = put(board,{date:day, complete:true, insights:[{title:'公开洞察'},{title:'私密洞察',private:true}],questions:[{question:'观察问题'}]})
  assert.equal(query('list','board',{day}).total,0)
  put(dir+'flow-receipt.json',{date:day,board:{status:'published',board,board_sha256:digest}})
  const data = query('list','board',{day})
  assert.equal(data.total,2)
  assert.equal(query('detail',data.rows[1].id).title,'观察问题')
  assert.equal(query('today.overview',day).board.insightsCount,1)
  put(board,{date:day,complete:true,insights:[{title:'篡改'}]})
  assert.equal(query('today.overview',day).board.available,false)
  assert.equal(query('detail',data.rows[1].id),null)
})

test('judgment versions require matching public index and current revision', t => {
  const {put,query} = fixture(t)
  const id = 'sample'
  const current = { id, version:2, lifecycle:'published', headline:'新版' }
  put('cortexOS/index.json',{judgments:[current]})
  for (const v of [1,2,3]) put('cortexOS/judgments/sample/versions/0000000'+v+'.json',
    {id, version:v, saved_at:day+'T00:00:00Z',record:{lifecycle:'published',headline:v===1?'旧版':'新版',statement:'内容'}})
  assert.equal(query('list','changes',{}).total,1)
  assert.equal(query('detail','judgment-sample',{v:'1'}).title,'旧版')
  assert.equal(query('detail','judgment-sample').versions.length,2)
  assert.equal(query('detail','judgment-sample',{v:'3'}),null)
  put('cortexOS/index.json',{judgments:[{...current,headline:'不一致'}]})
  assert.equal(query('detail','judgment-sample',{v:'1'}),null)
})

test('decisions require applied receipts and exclude revoked, unrelated and untrusted links', t => {
  const {put,query} = fixture(t)
  const rows = ['a','b','c','d'].map(event_id => ({event_id,type:'desk.set',value:{kind:'research',id:question,
    title:'测试判断',action:'yes',link:'javascript:alert(1)'}}))
  rows.push({event_id:'undo',type:'retract',target:{id:'b'}})
  rows[3].type = 'other'
  put('learningOS/personal/events.jsonl',rows.map(row => JSON.stringify(row)).join('\n'))
  put('learningOS/personal/receipts.jsonl',rows.map(({event_id}) =>
    JSON.stringify({event_id,status:event_id==='c'?'failed':'applied'})).join('\n'))
  put('learningOS/personal/参与/执行.jsonl', {event:'a',day,stage:'review',detail:'已核对'})
  const result = query('history')
  assert.deepEqual(result[0].effects,['2025-02-03 · review · 已核对'])
  assert.deepEqual(result.map(r => r.event),['a'])
  assert.equal(result[0].link,'')
})

test('today edition compares source digests and refuses private stories and unsafe source paths', t => {
  const {put,query} = fixture(t)
  const path = 'raw/bodies/test.md'
  const sha256 = put(path,'正文')
  const legacy = 'raw/legacy/test.md'
  put(legacy,'正文')
  put('learningOS/personal/weread/研究选读/'+day+'.json',{day,stories:[
    {id:'public',title:'选读',sources:[{path,sha256},{path,sha256:'0'.repeat(64)},{path:'../other.md'},{path:legacy,sha256},{path:legacy}]},
    {id:'private',title:'不可见',private:true},
  ]})
  const result = query('today.edition',day)
  assert.equal(result.stories.length,1)
  assert.deepEqual(result.stories[0].sources.slice(0,2).map(r=>r.status),['verified','mismatch'])
  assert.ok(['restricted','rejected'].includes(result.stories[0].sources[2].status))
  assert.equal(result.stories[0].sources[3].status,'verified')
  assert.equal(result.stories[0].sources[4].excerpt,'')
  assert.equal(query('today.evidence',day,'private').found,false)
  assert.equal(query('today.edition','2999-01-01').ok,false)
})

function evidence(put) {
  const quote = '在六月的独立测试中，两个小组完成了同一项观察。'
  const body = '---\nsource_url: https://sample.example/public\n---\n# 初始报告\n\n' + quote + '\n'
  const sha256 = sha(body)
  const cid = '0123456789abcdef'
  const path = 'raw/bodies/'+day+'/'+cid+'-'+sha256.slice(0,16)+'.md'
  put(path,body)
  return {path,sha256,quote,line:6,cid}
}

test('evidence must match the body, digest, line and a public allowed archive path', t => {
  const {put,library,query} = fixture(t)
  const ref = evidence(put)
  const verify = patch => verifyEvidenceRef(library,{...ref,...patch},new Map())
  assert.equal(verify({}).quote,ref.quote)
  for (const patch of [{line:5},{line:1,quote:'---'},{line:2,quote:'source_url:'},{quote:'没有出现的句子'},
    {path:'../outside.md'},{path:'raw/bodies/private/unknown.md'},{sha256:'0'.repeat(64)},{private:true}])
    assert.equal(verify(patch),null)
  const record = {id:question,question:'核对正文',since:day,status:'open',events:[
    {at:day+'T02:00:00Z',kind:'backfill',note:'补查',evidence:[ref,{...ref,line:99,quote:'隐藏的引文'}]}],
    facets:[{id:'F',text:'检查来源',evidence:[ref]}]}
  put('cortexOS/pending/'+question+'.json',record)
  const row = query('detail',question)
  assert.equal(row.question.events[0].expected,2)
  assert.equal(row.question.events[0].proofs.length,1)
  assert.equal(row.question.facets[0].proofs[0].quote,ref.quote)
  assert.equal(row.choiceVersion,'r1-e1')
  assert.equal(query('list','questions',{scope:'sources'}).total,1)
  assert.doesNotMatch(JSON.stringify(row),/raw\/bodies|隐藏的引文/)
  assert.equal(query('detail',question,{entry:'B-'+day+'-1'}),null)
  put(ref.path,'不同的原件')
  assert.deepEqual(query('detail',question).question.events[0].proofs,[])
})

test('sealed board, selection and original links reject stale rounds and stale registered material', t => {
  const {root,put,query} = fixture(t)
  const ref = evidence(put)
  const report = 'report-'+'1'.repeat(20)
  const database = join(root,'learningOS/personal/weread/阅读站.sqlite')
  mkdirSync(dirname(database),{recursive:true})
  const db = new DatabaseSync(database)
  db.exec('CREATE TABLE item(id TEXT,kind TEXT,title TEXT,day TEXT,payload TEXT); CREATE TABLE source(id TEXT,path TEXT); CREATE TABLE source_file(path TEXT,sha256 TEXT,proof TEXT)')
  db.prepare('INSERT INTO item VALUES(?,?,?,?,?)').run(report,'report','已登记报告',day,'{}')
  db.prepare('INSERT INTO source VALUES(?,?)').run(report,ref.path)
  db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(ref.path,ref.sha256,'body')
  db.close()
  const base = 'runs/pipeline/'+day+'/research/'
  put('cortexOS/pending/'+question+'.json',{id:question,question:'重查',since:day,status:'open',round:2,
    events:[{kind:'reopen',round:2,at:day+'T11:00:00Z'}]})
  const entry = {id:'lead-1',question:'有依据的问题',observation:'观察',disciplines:['社会学'],
    pending_id:question,pending_round:1,sources:[ref]}
  const board = base+'board.json'
  const hash = put(board,{date:day,complete:true,questions:[entry,{...entry,id:'lead-2',sources:[{...ref,quote:'错引'}]}]})
  put(base+'flow-receipt.json',{date:day,board:{status:'published',published_at:day+'T04:00:00Z',board,board_sha256:hash}})
  put(base+'selection.json',{date:day,created_at:day+'T05:00:00Z',items:[
    {id:'chosen',state:'queued',pending_id:question,pending_round:1,title:'第一轮安排',sources:[ref]},
    {id:'excluded-row',state:'queued',title:'隐藏安排',private:true},
    {id:'invalid',state:'queued',title:'失效安排',sources:[{...ref,line:200}]}]})
  const slate = query('list','board',{day})
  assert.equal(slate.total,1)
  assert.equal(slate.rows[0].inactive,'原轮次已结束')
  assert.equal(slate.selection.items.length,2)
  assert.equal(slate.selection.items[0].pending,null)
  assert.equal(slate.selection.items[0].pendingRoundMismatch,true)
  assert.equal(slate.selection.items[1].state,'invalid_source')
  assert.equal(query('detail',slate.rows[0].id).proofs[0].href,
    '/original/'+report+'?ref='+sha(ref.path).slice(0,20)+'&sha='+ref.sha256+'&at=6#line-6')
  assert.doesNotMatch(JSON.stringify(slate),/隐藏安排|错引|raw\/bodies/)
  put(ref.path,'原件已变')
  assert.equal(query('list','board',{day}).total,0)
  assert.equal(query('selection',day).items[0].state,'invalid_source')
})

test('research map needs the same checked material, item ownership and selected signal day', async t => {
  const {root,put,query} = fixture(t)
  const ref = evidence(put)
  const id = 'case-example'
  const database = join(root,'learningOS/personal/weread/阅读站.sqlite')
  mkdirSync(dirname(database),{recursive:true})
  const db = new DatabaseSync(database)
  db.exec('CREATE TABLE item(id TEXT,kind TEXT,title TEXT,day TEXT,payload TEXT); CREATE TABLE source(id TEXT,path TEXT); CREATE TABLE source_file(path TEXT,sha256 TEXT,proof TEXT)')
  db.prepare('INSERT INTO item VALUES(?,?,?,?,?)').run(id,'case','文章标题',day,'{}')
  db.prepare('INSERT INTO source VALUES(?,?)').run(id,ref.path)
  db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(ref.path,ref.sha256,'body')
  db.close()
  const one = {id:question,question:'示例问题',since:day,status:'open',events:[{at:day+'T01:00:00Z',evidence:[ref]}]}
  put('cortexOS/pending/'+question+'.json',one)
  put('cortexOS/pending/q-20250203-2.json',{...one,id:'q-20250203-2',events:[{at:day+'T01:00:00Z',evidence:[{...ref,quote:'假引文'}]}]})
  put('cortexOS/pending/q-20250203-3.json',{...one,id:'q-20250203-3',private:true})
  put('runs/novelty/daily/'+day+'.json',{date:day,schema:1,status:'ok',items:[
    {topic_id:'topic',title:'新发现',category:'thing',evidence:[{...ref,line_start:6,url:'https://sample.example/public'}]}]})
  const matched = await query('mapSignal',day,'topic')
  assert.deepEqual(matched.rows.map(row => row.id),[question])
  assert.deepEqual(query('mapItem',id).rows.map(row => row.id),[question])
  assert.equal(await query('mapSignal','2025-02-01','topic'),null)
  assert.equal(await query('mapSignal',day,'other'),null)
  assert.equal(query('mapItem','other'),null)
  assert.equal(query('mapItem','note-example'),null)
  put(ref.path,'实例已变')
  assert.equal((await query('mapSignal',day,'topic')).rows.length,0)
  assert.equal(query('mapItem',id).rows.length,0)
})

test('source feedback stops at replacement and reopening and never treats a local id as an applied choice', t => {
  const {put,query} = fixture(t)
  const events = [
    {round:1,at:day+'T07:30:00Z',kind:'answer',note:'选择之前'},
    {round:1,at:day+'T08:00:00Z',kind:'answer',note:'同一时刻'},
    {round:1,at:day+'T08:30:00Z',kind:'answer',note:'第一轮进展'},
    {round:1,at:day+'T09:30:00Z',kind:'answer',note:'改选后进展'},
    {round:2,at:day+'T10:00:00Z',kind:'reopen',note:'重开'},
    {round:2,at:day+'T11:00:00Z',kind:'answer',note:'第二轮进展'},
  ]
  put('cortexOS/pending/'+question+'.json',{id:question,question:'问题',since:day,status:'open',round:2,events})
  const logs = ['a','b'].map((event_id,i) => ({event_id,type:'desk.set',recorded_at:day+'T0'+(i+8)+':00:00Z',
    value:{kind:'research',action:i ? 'no' : 'yes',title:'安排',id:question,link:'/research/'+question}}))
  put('learningOS/personal/events.jsonl',logs.map(row => JSON.stringify(row)).join('\n'))
  put('learningOS/personal/receipts.jsonl',logs.map(row => JSON.stringify({event_id:row.event_id,status:'applied'})).join('\n'))
  put('runs/pipeline/'+day+'/research/selection.json',{date:day,created_at:day+'T11:30:00Z',
    items:[{id:'future',state:'queued',title:'第二轮安排',pending_id:question,pending_round:2}]})
  assert.deepEqual(query('feedback','a').records.map(row => row.title),['第一轮进展'])
  const result = query('feedback','b')
  assert.deepEqual(result.records.map(row => row.title),['改选后进展'])
  assert.equal(result.schedule.length,0)
  assert.match(result.note,/重开/)
  assert.equal(query('feedback','local-unknown'),null)
})

test('original participation replies require the exact reader and event, including a challenge version', t => {
  const {put,query} = fixture(t)
  const reader_id = 'judgment-example'
  const first = {reader_id,event_id:'a',type:'challenge',target_version:2,value:{text:'公开质疑'}}
  const events = [first,{...first,event_id:'b',target_version:null},{...first,event_id:'c',target:{reader_id:'other'}},
    {...first,event_id:'d'},{...first,event_id:'e',reader_id:'other'},{...first,event_id:'f'},
    {event_id:'undo',type:'retract',target:{id:'d'}}]
  put('learningOS/personal/events.jsonl',events.map(row => JSON.stringify(row)).join('\n'))
  const rows = events.filter(r => r.event_id !== 'f').map(r => ({event_id:r.event_id,status:'applied'}))
  rows.push({event_id:'a',status:'rejected',detail:'当前证据不足'})
  put('learningOS/personal/receipts.jsonl',rows.map(row => JSON.stringify(row)).join('\n'))
  const replies = query('participation',reader_id)
  assert.deepEqual(replies.map(row => row.event_id),['a'])
  assert.equal(replies[0].received.target_version,2)
  assert.equal(replies[0].not_adopted.reason,'当前证据不足')
  assert.deepEqual(query('participation','../other'),[])
})

