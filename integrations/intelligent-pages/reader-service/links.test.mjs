import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createReader } from './service.mjs'
import { decodeStructured } from './structured-wire.mjs'
import { Library, sha } from './library.mjs'
import { linkQueries } from './links.mjs'

const date = '2025-01-01'
const qid = 'q-20250101-1'
const question = {space:'question',id:qid}
const old = {space:'claim',id:'resume',version:1}
const current = {space:'claim',id:'resume',version:2}
const mission = {space:'mission',id:'compare'}
const read = {space:'read',id:'case-demo'}
const doi = '10.1234/local'
const paper = {space:'paper',id:doi,authors:['Alice','林'],venue:'CHI',day:'2025'}
const evidence = '这是从报告正文核过的一句完整引文。'
const body = '# 资料\n\n' + evidence + '\n'
const cid = '0123456789abcdef'
const ref = {path:'raw/bodies/' + date + '/' + cid + '-' + sha(body).slice(0,16) + '.md',sha256:sha(body),quote:evidence,line:3}

function fixture(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(),'reader-links-')))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const root = join(dir,'reader'), atlas = join(dir,'atlas')
  const dbFile = join(root,'learningOS/personal/weread/阅读站.sqlite')
  const atlasFile = join(atlas,'data/atlas.sqlite')
  function write(path,value) {
    const file = join(root,path)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,typeof value === 'string' ? value : JSON.stringify(value))
  }
  function edit(path,update) {
    const doc = JSON.parse(readFileSync(join(root,path),'utf8'))
    update(doc)
    write(path,doc)
  }
  function db(file,fn) {
    mkdirSync(dirname(file),{recursive:true})
    const db = new DatabaseSync(file)
    try { fn(db) } finally { db.close() }
  }
  db(dbFile,db => {
    db.exec('CREATE TABLE item(id TEXT PRIMARY KEY,kind,grp,title,lead,day,ord,payload);' +
      'CREATE TABLE source(id,path); CREATE TABLE source_file(path,sha256,proof); CREATE TABLE edge(a,b,reason)')
    const insert = db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?)')
    function item(id,kind,title,data) { insert.run(id,kind,'组',title,'',date,0,JSON.stringify(data)) }
    item(read.id,'case','实验样例',{blocks:[{url:'https://doi.org/10.1234/LOCAL'}]})
    item('case-text','case','仅提及',{blocks:[{body:'这句话提到了 ' + doi}]})
    item('case-conflict','case','登记冲突',{blocks:[{doi:'10.1234/not-this',url:'https://doi.org/' + doi}]})
    item('future-7','future','验证方向',{})
    item('judgment-1','judgment','已登记判断',{code:'resume'})
    item('review-1','review','方向复盘',{})
    item('trend-1','trend','只有关键词',{})
    db.exec("INSERT INTO edge VALUES ('future-7','review-1','登记'), ('future-7','trend-1','关键词相似')")
    db.prepare('INSERT INTO source VALUES (?,?)').run(read.id,ref.path)
    db.prepare('INSERT INTO source_file VALUES (?,?,?)').run(ref.path,ref.sha256,'body')
  })
  db(atlasFile,db => {
    db.exec('CREATE TABLE papers(id INTEGER,doi TEXT,title TEXT,en TEXT,venue TEXT,year INTEGER,authorText TEXT)')
    db.prepare('INSERT INTO papers VALUES(?,?,?,?,?,?,?)').run(1,doi,'本地论文','Local Paper','CHI',2025,'["Alice","林"]')
  })
  write(ref.path,body)
  const index = {id:'resume',version:2,headline:'新版判断',statement:'检验结果',lifecycle:'published'}
  write('cortexOS/index.json',{judgments:[index]})
  for (const version of [1,2,3]) {
    const record = {headline:version === 1 ? '旧版判断' : '新版判断',statement:index.statement,lifecycle:index.lifecycle,
      ...(version === 2 && {references:[ref],links:{future:'futureOS/F-7-proof',missions:['researchOS/missions/compare']}})}
    write('cortexOS/judgments/resume/versions/0000000' + version + '.json',
      {id:'resume',version,record,saved_at:date + 'T11:00:00Z'})
  }
  write('researchOS/missions/compare/versions/00000001.json',
    {version:1,saved_at:date + 'T11:20:00Z',record:{mission_id:'compare',question:'实验任务'}})
  write('cortexOS/pending/' + qid + '.json',{id:qid,question:'实验问题',since:date,query:'HIDDEN_QUERY',judgment:{id:'resume',version:1},
    events:[{at:date + 'T12:00:00Z',evidence:[ref]}]})
  write('cortexOS/pending/q-20250101-2.json',{id:'q-20250101-2',question:'实验私密问题',since:date,private:true,events:[]})
  write('wiki/entities/persons/实验者/index.md','# 实验者\n\n个人档案内容不作为引文。')
  const finding = {topic_id:'same-topic',category:'view',title:'实验发现',rel:'update',
    evidence:[{...ref,cid,line_start:3,url:'https://example.test/signal'}]}
  for (const day of [date,'2025-01-02']) {
    write('runs/novelty/daily/' + day + '.json',{schema:1,status:'ok',date:day,
      items:[day === date ? finding : {...finding,title:'实验发现 · 次日',evidence:[{...finding.evidence[0],line_start:2}]}]})
  }

  const api = (linked = true) => createReader(root,undefined,undefined,undefined,linked ? {atlas:{root:atlas}} : undefined)
  const query = async (method,...args) => {
    const result = await api().readerQuery({method:'links.' + method,args})
    assert.equal(result.ok,true,result.error)
    return decodeStructured(result.wire)
  }
  return {root,atlas,write,edit,db,dbFile,atlasFile,api,query,
    resolve:(...targets) => query('resolve',targets),
    related:(target,phase='primary') => query('related',target,phase)}
}

test('a public question points to its recorded version, not a later assessment, and old pins survive a new edition', async t => {
  const f = fixture(t)
  const [q,v1,v2,unpublished,secret,wrongType] = await f.resolve(question,old,current,
    {...current,version:3},{...question,id:'q-20250101-2'},{...old,version:'1'})
  assert.deepEqual([q.status,v1.status,v2.status,unpublished.status,secret.status,wrongType.status],
    ['ok','ok','ok','missing','missing','missing'])
  assert.equal(v1.pin.title,'旧版判断')
  assert.equal(q.pin.version,undefined)
  const result = await f.related(question)
  assert.deepEqual(result.known.filter(r=>r.group==='record').map(r=>r.pin.version),[1])
  assert.ok(result.known.some(r=>r.pin.id === read.id && r.group==='source'))
  assert.doesNotMatch(JSON.stringify(result),/HIDDEN_QUERY|raw\/bodies|实验私密问题/)
  const history = await f.related(v1.pin)
  assert.ok(history.known.some(r=>r.pin.id===qid && r.group==='record'))
  assert.ok(history.known.some(r=>r.pin.space==='claim' && r.pin.version===2))
  assert.ok(!history.known.some(r=>r.pin.id==='future-7'))
  f.edit('cortexOS/index.json',doc => { doc.judgments[0].version = 3 })
  assert.deepEqual((await f.resolve(v1.pin,v2.pin)).map(r=>r.status),['ok','ok'])
  f.edit('cortexOS/judgments/resume/versions/00000001.json',doc => { doc.record.statement = '更改旧文' })
  assert.deepEqual({...(await f.resolve(v1.pin))[0]},{status:'changed'})
  f.edit('cortexOS/index.json',doc => { doc.judgments.push(doc.judgments[0]) })
  assert.deepEqual({...(await f.resolve(v1.pin))[0]},{status:'ambiguous'})
})

test('task, judgment, direction and reading records follow explicit links only', async t => {
  const f = fixture(t)
  const result = await f.related(current)
  const recorded = result.known.filter(r=>r.group==='record').map(r=>r.pin.id).sort()
  assert.deepEqual(recorded,['compare','future-7','judgment-1','review-1'])
  const back = await f.related(mission)
  assert.ok(back.known.some(r=>r.pin.id==='resume' && r.pin.version===2))
  const future = await f.related({space:'read',id:'future-7'})
  assert.ok(future.known.some(r=>r.pin.id==='compare'))
  assert.ok(future.known.every(r=>r.pin.id!=='trend-1'))
  const privateId = {...question,id:'q-20250101-2'}
  assert.deepEqual(await f.query('search',privateId.id,'research'),[])
  assert.equal((await f.query('search',qid,'research'))[0].id,qid)
  assert.deepEqual((await f.query('search','实验','research')).map(item => item.space).sort(),['mission','question'])
  f.edit('cortexOS/index.json',doc => { doc.judgments[0].statement = '索引不一致' })
  assert.equal((await f.resolve(old))[0].status,'missing')
})

test('only the authorized atlas resolves DOI metadata and the same explicit reference in both directions', async t => {
  const f = fixture(t)
  const without = await f.api(false).readerQuery({method:'links.resolve',args:[[paper]]})
  assert.deepEqual(decodeStructured(without.wire).map(row => ({...row})),[{status:'missing'}])
  const [item,wrongAuthors,wrongVenue] = await f.resolve(paper,{...paper,authors:['林','Alice']},{...paper,venue:'UIST'})
  assert.equal(item.status,'ok')
  assert.deepEqual([wrongAuthors.status,wrongVenue.status],['changed','changed'])
  const [hit] = await f.query('search','https://doi.org/10.1234/LOCAL','paper')
  assert.equal(hit.hash,item.pin.hash)
  assert.ok((await f.related(read)).known.some(r=>r.pin.id===doi && r.group==='record'))
  assert.deepEqual((await f.related(hit)).known.map(r=>r.pin.id),[read.id])
  f.db(f.atlasFile,db=>db.exec("UPDATE papers SET en='Edited title'"))
  assert.deepEqual({...(await f.resolve(hit))[0]},{status:'changed'})
  f.db(f.atlasFile,db=>db.exec('INSERT INTO papers SELECT * FROM papers'))
  assert.deepEqual({...(await f.resolve(hit))[0]},{status:'ambiguous'})
  assert.deepEqual(await f.query('search',doi,'paper'),[])
})

test('the same topic on two dates stays distinct and a bad passage or changed file cannot create a reverse link', async t => {
  const f = fixture(t)
  const hits = await f.query('search','实验发现','finding')
  assert.deepEqual(hits.map(r=>r.day),['2025-01-02',date])
  const initial = await f.related(read,'complete')
  const bySource = initial.known.filter(r=>r.group==='source')
  assert.deepEqual(bySource.map(r=>r.pin.space).sort(),['claim','finding','question'])
  assert.equal(bySource.find(r=>r.pin.space==='finding').pin.day,date)
  assert.deepEqual((await f.related(hits[1])).known.filter(r=>r.pin.space==='read').map(r=>r.pin.id),[read.id])
  assert.deepEqual({...(await f.resolve({...hits[1],day:hits[0].day}))[0]},{status:'changed'})
  assert.equal((await f.resolve({space:'finding',id:hits[1].id}))[0].status,'missing')
  f.write(ref.path,'正文变化')
  const stale = await f.related(read,'complete')
  assert.equal(stale.known.some(r=>r.group==='source'),false)
  assert.equal((await f.resolve(hits[1]))[0].status,'changed')
  assert.equal((await f.related(question)).known.some(r=>r.group==='source'),false)
})

test('entity search resolves current dossiers without returning their text or following a symlink', async t => {
  const f = fixture(t)
  const home = join(f.root,'wiki/entities/persons/实验者')
  symlinkSync(home,home + '别名','dir')
  const hits = await f.query('search','实验者','entity')
  assert.equal(hits.length,1)
  const [result] = await f.resolve(hits[0])
  assert.equal(result.status,'ok')
  assert.deepEqual(result.passages,[])
  assert.doesNotMatch(JSON.stringify(result),/个人档案内容/)
  f.write('wiki/entities/persons/实验者/index.md','# 实验者\n\n另一段介绍。')
  assert.equal((await f.resolve(hits[0]))[0].status,'ok')
  f.write('wiki/entities/persons/实验者/index.md','# 改名\n\n另一段介绍。')
  assert.equal((await f.resolve(hits[0]))[0].status,'changed')
  assert.deepEqual(await f.query('search','../','other'),[])
})

test('an original replaced during a lookup cannot authorize a stale association, and oversized requests are bounded', async t => {
  const f = fixture(t)
  const library = new Library(f.root)
  t.after(() => library.close())
  const bytes = library.bytes.bind(library)
  let replaced = false
  library.bytes = (name,limit) => {
    const value = bytes(name,limit)
    if (!replaced && name === ref.path) {
      replaced = true
      f.write(name,'在快照与回复之间被替换的原件')
    }
    return value
  }
  const result = await linkQueries(library)['links.related'](read,'primary')
  assert.equal(replaced,true)
  assert.deepEqual(result,{status:'changed'})
  assert.equal((await f.api().readerQuery({method:'links.resolve',args:[Array(65).fill(read)]})).status,413)
})
