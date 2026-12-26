import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { libraryQueries } from './library.mjs'

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE item(id TEXT PRIMARY KEY,kind TEXT,grp TEXT,title TEXT,day TEXT,ord INTEGER,lead TEXT,search TEXT,payload TEXT);
    CREATE TABLE meta(k TEXT,v TEXT);
    INSERT INTO meta VALUES('stats','{"edition":"2026-01-01","dialogue":"2026-01-02"}');
    CREATE TABLE edge(a TEXT,b TEXT,reason TEXT,weight INTEGER);
    CREATE TABLE records(id INTEGER PRIMARY KEY,kind TEXT,title TEXT,note TEXT,d TEXT);
    INSERT INTO records VALUES(12,'调研','早期调查','查找历史','2024-01-01');
    CREATE TABLE source(id TEXT,path TEXT);
    CREATE TABLE source_file(path TEXT,sha256 TEXT,proof TEXT);`)
  const insert = db.prepare("INSERT INTO item VALUES(?,?,?,?, '2026-01-01', 1, '', ?, ?)")
  const put = (id, kind, title, payload = {}) => insert.run(id, kind, '组', title, title, JSON.stringify(payload))
  put('trend-t', 'trend', '观察一')
  put('trend-z', 'trend', '观察二')
  put('topic-T1', 'topic', '题目', {ask:'查询提问'})
  put('report-en','report','题目', {filename:'日报/EN/d.md'})
  put('note-a','note','书', {blocks:[{meta:'本地导出第 42 行', quote:'片段'}]})
  put('future-01','future','方向', {growth:{status:'candidate'}})
  db.exec("INSERT INTO edge VALUES('topic-T1','trend-t','编选关联',85)")
  const data = {dialogue:{through:'2026-01-02'}, end:'2026-01-02',groups:[],domains:[],
    cards:[{id:'t',title:'观察一',angles:{one:'角度一'},lens:['one'],tags:['ai']},{id:'z',title:'观察二',angles:{},lens:[],tags:[]}],
    lenses:{one:'角度'},topics:{ai:'主题'},links:[{a:'t',b:'z',kind:'对照',title:'对比'}],
    trails:[{id:'line',title:'路线',steps:['t','z']}]}
  const json = new Map()
  const library = {book:()=>db,archive:()=>db,json:name=>json.get(name),
    bytes:name=>name==='projections/观澜.html'?Buffer.from('<script>alert(0)</script><script id="edition">'+JSON.stringify(data)+'</script>'):null}
  const queries=libraryQueries(library)
  return {db,data,json,queries,browse:queries['columnLibrary.browse']}
}

test('趋势按角度和主题取交集，路线保留同一条目的引用与关联选题', t=>{
  const {browse,queries}=fixture(t)
  const result=browse('trend',{lens:'one',tag:'ai'})
  assert.equal(result.count,1)
  assert.equal(result.rows[0].ask,'角度一')
  assert.equal(result.rows[0].topics[0].id,'topic-T1')
  const atlas=queries['columnLibrary.atlas']()
  assert.equal(atlas.trails[0].steps[0].card,atlas.links[0].a)
  assert.equal(queries['columnLibrary.pitchesFor'](['trend-t'])[0].id,'topic-T1')
  assert.equal(browse('trend',{lens:'missing'}).count,2)
})
test('旧版图谱不拼接新索引，仍可翻阅趋势', t=>{
  const {data,queries,browse}=fixture(t)
  data.cards[0].title='旧标题'
  assert.equal(queries['columnLibrary.atlas'](),null)
  assert.equal(browse('trend',{lens:'one'}).count,2)
})
test('全站检索保留类型计数、题号与追问，排除英文版，历史库按原编号回查',t=>{
  const {browse}=fixture(t)
  assert.equal(browse('all',{q:'题目'}).count,1)
  assert.equal(browse('all',{q:'t1 查询提问'}).rows[0].id,'topic-T1')
  const scoped=browse('all',{scope:'note'})
  assert.equal(scoped.count,1)
  assert.ok(scoped.scopes.some(r=>r.kind==='trend' && r.n===2))
  assert.match(scoped.rows[0].linkHash,/^[a-f0-9]{64}$/)
  assert.equal(browse('archive',{q:'历史',group:'调研',day:'2024-01-01'}).rows[0].id,'record-12')
  assert.equal(browse('archive',{q:'查找',group:"' OR 1=1 --"}).count,0)
})
test('探索池按进度、来源和编号查找，失效线索不得生成可点击目标', t=>{
  const {json,queries,browse}=fixture(t)
  const pool=queries['columnLibrary.exploration']
  assert.equal(pool({}).available,false)
  json.set('runs/pipeline/futures/exploration/pool.json',{items:[
    {id:'Q1',date:'2026-01-01',question:'问题一',refs:[{id:'trend-z',category:'trend'},{id:'missing'}],decision:{status:'filed',target:'F-01'}},
    {id:'Q2',date:'2026-01-02',question:'问题二',refs:[],decision:{status:'merge',target:'Q1'}}]})
  const match=pool({state:'filed',source:'opinions'})
  assert.equal(match.rows.length,1)
  assert.equal(match.availableSources.has('trend-z'),true)
  assert.equal(match.availableSources.has('missing'),false)
  assert.equal(match.availableSources.has('future-01'),true)
  assert.equal(pool({q:'Q2'}).rows[0].into,'问题一')
  assert.deepEqual(browse('future',{}).activeIds,['future-01'])
})

function topicFixture(t) {
  const base = fixture(t)
  const topic = {
    id:'T1', title:'题目', group:'专题', sectionTitle:'第一节', comment:'导语', ask:'问题',
    keys:[], directions:[{ name:'看现场', plan:'继续追问' }], replay:[], web:[], reportQuotes:[], archiveReadings:[],
    originals:[{ r:1, src:'../private.md', title:'原件', guide:'指引', text:'原文' }],
    talk:{ep:'1',s:'2',episode:{title:'节目'},speaker:'受访者',excerpt:'独有片段',relation:'同题讨论'},
    opening:{r:1,voice:'p/1/2',kind:'节目',note:'开场'},
  }
  const data = {edition:'2026-01-01',topics:[topic],groups:[{name:'专题'}],
    series:[{title:'研究路线',items:[{k:'T1'},{k:'T9'}]}]}
  base.json.set('learningOS/personal/weread/选题库/选题.json',data)
  return {...base,topic,edition:data,topics:base.queries['columnLibrary.topics'],article:base.queries['columnLibrary.topic']}
}

test('选题按编号、访谈、写法及系列检索，原件不允许路径越界', t=>{
  const {topics,article,browse}=topicFixture(t)
  const page=topics({q:'t1',material:'same'})
  assert.equal(page.rows.length,1)
  assert.equal(page.rows[0].clip,'独有片段')
  assert.equal(page.rows[0].original.src,undefined)
  assert.equal(page.rows[0].raw,undefined)
  assert.equal(topics({q:'看现场 受访者'}).count,1)
  assert.equal(topics({material:'adjacent'}).count,0)
  assert.deepEqual(topics({view:'series',q:'研究路线'}).series[0].items,[{k:'T1'}])
  assert.equal(article('topic-T1').raw.originals[0].src,undefined)
  assert.equal(article('topic-T2'),null)
  assert.equal(article('../topic-T1'),null)
  assert.equal(browse('all',{q:'独有片段'}).rows[0].id,'topic-T1')
})
test('旧版、少题或题号复用时，保留通用索引且不拼接错误原件', t=>{
  for (const scenario of ['edition','missing','reused']) {
    const {topics,article,browse,edition,db,topic}=topicFixture(t)
    if(scenario==='edition') edition.edition='2025-12-31'
    if(scenario==='missing') db.exec("INSERT INTO item VALUES('topic-T2','topic','组','题二','','','','','{}')")
    if(scenario==='reused') topic.title='上一版使用的标题'
    assert.equal(topics({}),null,scenario)
    assert.equal(article('topic-T1'),null,scenario)
    assert.equal(browse('topic',{}).available,true)
  }
})
test('长章节借助本书中的笔记编号回查，不跳至同名截断章节或其他书籍', t=>{
  const {db,browse}=fixture(t)
  const title='章节标题'.repeat(250)
  const add=db.prepare("INSERT INTO item VALUES(?,'note','组',?,'2026-01-01',2,'','',?)")
  add.run('note-b','书',JSON.stringify({blocks:[{title:title+'甲'}]}))
  add.run('note-c','书',JSON.stringify({blocks:[{title:title+'乙'}]}))
  add.run('note-d','别本',JSON.stringify({blocks:[{title:title+'甲'}]}))
  const book=browse('note',{book:'书'})
  assert.equal(book.notes.chapters.find(x=>x.name===title+'甲').ref,'note-b')
  assert.deepEqual(browse('note',{book:'书',chapterRef:'note-b'}).rows.map(x=>x.id),['note-b'])
  assert.deepEqual(browse('note',{book:'书',chapter:title+'乙'}).rows.map(x=>x.id),['note-c'])
  assert.equal(browse('note',{book:'书',chapterRef:'note-d'}).count,0)
  assert.equal(browse('note',{book:'书',chapterRef:'../note-b'}).count,0)
})
