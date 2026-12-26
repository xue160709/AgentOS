import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { seedReader } from '../../../examples/project-apps/reference-fixtures/index.mjs'
import { Library, sha } from './library.mjs'
import { createReader } from './service.mjs'
import { calendar } from './calendar.mjs'
import { decodeStructured } from './structured-wire.mjs'

function fixture(t) {
  const root = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.report-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const data = seedReader(root)
  const api = createReader(root)
  async function query(method, ...args) {
    const result = await api.readerQuery({method, args})
    assert.equal(result.ok, true, method + ' ' + result.error)
    return decodeStructured(result.wire)
  }
  function edit(change, name = 'learningOS/personal/weread/阅读站.sqlite') {
    const db = new DatabaseSync(join(root, name))
    try { change(db) } finally { db.close() }
  }
  const json = (name, change) => {
    const path = join(root, name), data = JSON.parse(readFileSync(path, 'utf8'))
    change(data)
    writeFileSync(path, JSON.stringify(data))
  }
  return { ...data, query, edit, json }
}

test('draft-to-index navigation pins the visible issue and distinguishes changed or duplicate copies', async t => {
  const { root, ids, last, query, edit } = fixture(t)
  const file = '今日主线/' + last + '.md'
  const local = () => query('data.localReports', '', file)
  const issue = await local()
  assert.deepEqual({...issue.indexed}, { id: ids[last].threads, day: last, matches: true })
  const detail = await query('data.detail', ids[last].threads)
  assert.equal(detail.reportLinks['../技术日报/' + last + '.md'], ids[last].tech)
  writeFileSync(join(root, 'daily-reports', file), '# 新草稿')
  assert.equal((await local()).indexed.matches, false)
  edit(db => db.prepare("INSERT INTO item SELECT 'report-dup',kind,grp,title,lead,day,ord,search,payload FROM item WHERE id=?").run(ids[last].threads))
  assert.equal((await local()).indexed, undefined)
  assert.equal((await local()).ambiguous, true)
  const bulletin = await query('research.bulletin', last)
  assert.equal(bulletin.find(row => row.key === 'threads').state, 'ambiguous')
  assert.equal(bulletin.find(row => row.key === 'threads').id, undefined)
})

test('two exact legs reconstruct a reading path, while a keyword coincidence cannot serve as a hub', async t => {
  const { ids, last, query, edit } = fixture(t)
  const issue = ids[last].brief
  const old = 'pitch-' + last + '-topic-fixture'
  edit(db => {
    const item = db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)')
    for (const [id,kind] of [['need-1','need'],['need-2','need'],['topic-fixture','topic']])
      item.run(id,kind,'分组',id,'',last,7,id,'{}')
    const edge = db.prepare('INSERT INTO edge VALUES (?,?,?,?)')
    edge.run('need-1',issue,'专题引用日报',90)
    edge.run(issue,'need-2','关键词候选',30)
    edge.run('topic-fixture','need-1','编选关联',90)
    edge.run('need-2','topic-fixture','编选关联',90)
    edge.run(issue,'topic-fixture','经痛点专题联读',50)
    db.prepare('INSERT INTO meta VALUES (?,?)').run('prior:' + old,'topic-fixture')
  })
  for (const [source,target] of [[issue,'topic-fixture'],['topic-fixture',issue]]) {
    const row = (await query('data.detail',source)).links.find(x => x.id === target)
    assert.deepEqual(row.via.map(x=>({...x})), [{id:'need-1',title:'need-1'}])
  }
  assert.equal((await query('data.detail',old)).prior.id,'topic-fixture')
  assert.equal(await query('data.detail',old + '-unrelated'),null)
})

test('registered source lookup requires a visible parent and returns only siblings of that exact source', async t => {
  const {root,ids,last,query,edit} = fixture(t)
  const body = '第一行\n这条来源只供核对。\n', digest = sha(body)
  const file = 'raw/bodies/' + last + '/0123456789abcdef-' + digest.slice(0,16) + '.md'
  const ref = sha(file).slice(0,20)
  mkdirSync(dirname(join(root,file)),{recursive:true})
  writeFileSync(join(root,file),body)
  const {brief,product} = ids[last]
  edit(db => {
    db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(file,digest,'body')
    db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)').run('report-hidden','report','技术日报','隐藏版','',last,0,'EN',
      JSON.stringify({filename:'技术日报/EN/'+last+'.md',md:'hidden'}))
    for (const id of [brief,product,'report-missing','report-hidden'])
      db.prepare('INSERT INTO source VALUES (?,?)').run(id,file)
  })
  const original = id => query('data.originalDocument', id, {ref,digest})
  assert.deepEqual((await original(brief)).siblings.map(row => row.id), [product])
  for (const id of ['report-missing','report-hidden']) {
    assert.equal(await original(id), null)
    assert.deepEqual(await query('data.sourceFiles', id), [])
  }
  writeFileSync(join(root,file),body + '版本改变')
  assert.equal(await original(brief),null)
})

test('invalid and incomplete morning receipts never appear as punctual, other days remain readable', t => {
  const {root,last,edit} = fixture(t)
  edit(db => db.prepare("UPDATE daily SET data=json_remove(data,'$.reports.技术日报') WHERE day=?").run(last),
    'runs/schedule/run-stats.sqlite')
  const library = new Library(root)
  try {
    const rows = calendar(library, new Date(last + 'T13:00:00+08:00'))
    assert.equal(rows.at(-1).state,'未核时')
    assert.equal(rows.at(-1).checked,false)
    assert.equal(rows.at(-2).state,'准时')
  } finally { library.close() }
})

test('duplicate briefing versions and conflicting question origins cannot cross-link an entry', async t => {
  const { ids, last, query, edit, json } = fixture(t)
  const id = 'q-20261224-1'
  const entry = 'B-' + last + '-1'
  json('cortexOS/pending/' + id + '.json', q => { q.origin.path = 'daily-reports/情报日报/2026-12-23.md' })
  assert.equal(await query('research.question',id,entry),null)
  edit(db => db.prepare("INSERT INTO item SELECT 'report-duplicate',kind,grp,title,lead,day,ord,search,payload FROM item WHERE id=?").run(ids[last].brief))
  assert.deepEqual(await query('research.dailyEntries',last),[])
  assert.equal((await query('research.bulletin',last)).find(row => row.key === 'threads').state,'archive')
})

test('same-day links and reverse citations cannot expose an excluded language or a card from another date', async t => {
  const { ids,last,query,edit } = fixture(t)
  const issue = ids[last].product, card = 'product-fixture'
  edit(db => {
    const insert = db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)')
    insert.run(card,'product','产品卡','产品','',last,10,'产品','{}')
    insert.run('report-hidden','report','产品日报','隐藏报告','',last,1,'EN',
      JSON.stringify({filename:'产品日报/EN/'+last+'.md',md:'〔P:test〕'}))
    for (const report of [issue,ids['2026-12-23'].product,'report-hidden'])
      db.prepare('INSERT INTO report_card VALUES (?,?,?,?,?)').run(report,card,'〔P:test〕','day',1)
  })
  const item = {id:card,kind:'product',day:last}
  assert.deepEqual((await query('data.citedBy', item)).map(row => row.id),[issue])
  assert.equal((await query('data.issueCards',{kind:'report',id:'report-hidden'})).size,0)
})

test('topic quotations and trend markers require the matching edition, registered file and exact version', async t => {
  const { root, last, query, edit } = fixture(t)
  const body='原始上下文。\n查找这个句子。\n作者补充。\n', digest=sha(body)
  const file='raw/bodies/'+last+'/0123456789abcdef-'+digest.slice(0,16)+'.md'
  const ref=sha(file).slice(0,20)
  const put=(name,content)=>{
    const path=join(root,name)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,content)
  }
  put(file,body)
  edit(db=>{
    db.prepare('INSERT INTO source_file VALUES (?,?,?)').run(file,digest,'body')
    for (const [id,kind,title] of [['topic-A1','topic','采访选题'], ['trend-ab','trend','对照趋势']]){
      db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)').run(id,kind,'分组',title,'',last,10,title,'{}')
      db.prepare('INSERT INTO source VALUES (?,?)').run(id,file)
    }
  })
  const topic={id:'A1',title:'采访选题',keys:[],directions:[],talk:{episode:{}},replay:[],web:[],
    archiveReadings:[],reportQuotes:[],opening:{r:1,voice:''},originals:[{r:1,src:file,line:2,text:'查找这个句子。'}]}
  const topicPath='learningOS/personal/weread/选题库/选题.json'
  put(topicPath,JSON.stringify({edition:last,topics:[topic],series:[],groups:[]}))
  const original=id=>query('data.originalDocument',id,{ref,digest})
  const doc=await original('topic-A1')
  assert.equal(doc.hasTopic,true)
  assert.deepEqual(doc.ranges.map(r=>r.line),[2])
  put(topicPath,JSON.stringify({edition:'2026-12-23',topics:[topic],series:[],groups:[]}))
  assert.equal((await original('topic-A1')).hasTopic,false)
  const edition = {dialogue:{through:last},end:last,groups:[],domains:[],links:[],trails:[],lenses:{},topics:{},
    sources:[{path:file,sha:digest}],cards:[{id:'ab',title:'对照趋势',lens:[],tags:[],
      refs:[{src:0,who:'作者',text:'标注',marks:[{line:3},{line:2}]}]}]}
  const writeProjection=()=>put('projections/观澜.html','<script id="edition">'+JSON.stringify(edition)+'</script>')
  writeProjection()
  const trend=await original('trend-ab')
  assert.equal(trend.sameFile,true)
  assert.deepEqual(trend.ranges.map(r=>r.line),[2,3])
  edition.sources[0].sha='0'.repeat(64)
  writeProjection()
  const changed=await original('trend-ab')
  assert.equal(changed.sameFile,false)
  assert.deepEqual(changed.ranges,[])
  assert.equal(changed.ref.title,'作者')
})

test('linked question receipts resolve exact registered quotes without disclosing raw paths or extracts', async t => {
  const { root, last, ids, query, edit, json } = fixture(t)
  const quote = 'RAW_CITATION 与本文的登记行一致。'
  const body = '# 原始材料\n\n' + quote + '\n后续内容。\n', digest = sha(body)
  const path = 'raw/bodies/' + last + '/0123456789abcdef-' + digest.slice(0,16) + '.md'
  mkdirSync(dirname(join(root,path)), { recursive:true })
  writeFileSync(join(root,path),body)
  const id = 'q-20261224-1', entry = 'B-' + last + '-1'
  const proof = { path, sha256:digest, line:3, quote }
  json('cortexOS/pending/' + id + '.json', q => {
    q.round = 2
    q.events[1].evidence = [proof, {...proof,line:4}, {...proof,private:true}, {...proof,quote:'错误引文'}]
    q.facets = [{id:'F2',text:'分项追问',status:'partial',evidence:[proof]}]
  })
  const question = () => query('research.question', id, entry)
  assert.deepEqual((await question()).events[1].proofs, [])
  edit(db => {
    db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(path,digest,'body')
    db.prepare('INSERT INTO source VALUES(?,?)').run(ids[last].brief,path)
  })
  const row = await question()
  assert.equal(row.facets[0].hasPriorRoundMaterial,true)
  const expected = {id:ids[last].brief,ref:sha(path).slice(0,20),sha:digest,at:'3'}
  assert.deepEqual(row.events[1].proofs.map(x=>({...x})),[expected])
  assert.deepEqual(row.facets[0].proofs.map(x=>({...x})),[expected])
  assert.doesNotMatch(JSON.stringify(row),/RAW_CITATION|raw\/bodies/)
  assert.equal((await query('data.originalDocument',expected.id,expected)).ranges[0].line,3)
  writeFileSync(join(root,path),body + '已变化。')
  assert.deepEqual((await question()).events[1].proofs,[])
  assert.equal(await query('data.originalDocument',expected.id,expected),null)
})

test('a receipt from another Shanghai day is neither a punctual run nor a valid delivery check', async t => {
  const {root,last,edit,json,query} = fixture(t)
  const stamp = last + 'T17:10:00Z'
  edit(db => db.prepare("UPDATE daily SET data=json_set(data,'$.checked_at',?) WHERE day=?").run(stamp,last),
    'runs/schedule/run-stats.sqlite')
  json('runs/schedule/deadline-' + last + '.json', record => {record.checked_at = stamp})
  const library = new Library(root)
  try {
    const rows = calendar(library,new Date(last + 'T13:00:00+08:00'))
    assert.equal(rows.at(-1).state,'未核时')
    assert.equal(rows.at(-1).checked,false)
    assert.ok(rows.at(-1).files.every(file=>file.ok===null))
  } finally { library.close() }
  const flow = await query('research.dailyRun',last)
  assert.equal(flow.invalidDeadline,true)
  assert.equal(flow.deadline,null)
})

test('a folder bound to daily drafts only can select dates without borrowing sibling delivery records', async t => {
  const {root,last,first} = fixture(t)
  const reader = createReader(join(root,'daily-reports'))
  const local = async (method,...args) => {
    const answer = await reader.readerQuery({method,args})
    assert.equal(answer.ok,true)
    return decodeStructured(answer.wire)
  }
  assert.deepEqual((await local('research.libraryDays')).slice(0,1),[last])
  const issue = await local('data.localReports','','',first)
  assert.equal(issue.selected,'今日主线/' + first + '.md')
  assert.equal(issue.indexed,undefined)
  assert.equal(issue.days[0],last)
  assert.ok((await local('data.localReports','','今日主线/' + last + '.md',first)).error)
  const versions = await local('research.bulletin',first)
  assert.equal(versions[0].local,'情报日报/' + first + '.md')
  assert.ok(versions.every(r => !r.id && r.state === 'unavailable'))
  assert.deepEqual(await local('research.dailyEntries',first),[])
})
