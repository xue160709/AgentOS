import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import {
  mkdtempSync, realpathSync, rmSync, statSync, readdirSync, readFileSync, mkdirSync, writeFileSync, symlinkSync,
  copyFileSync, linkSync, renameSync, unlinkSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { seedReader } from '../../../examples/project-apps/reference-fixtures/index.mjs'
import { calendar } from './calendar.mjs'
import { Library, sha } from './library.mjs'
import { createReader } from './service.mjs'
import { decodeStructured } from './structured-wire.mjs'

const readerFile = 'learningOS/personal/weread/阅读站.sqlite'
const runsFile = 'runs/schedule/run-stats.sqlite'

function temp(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'reader-')))
  t.after(() => rmSync(dir, { recursive:true, force:true }))
  return dir
}
function client(root, snapshotRoot) {
  const api = createReader(root,snapshotRoot)
  return async (method, ...args) => {
    const result = await api.readerQuery({method,args})
    assert.equal(result.ok, true, method + ' ' + result.error)
    return decodeStructured(result.wire)
  }
}
function fixture(t) {
  const dir = temp(t), root = join(dir,'本地 资料')
  const data = seedReader(root)
  return { dir, root, ...data, query:client(root) }
}
function dbEdit(path, edit) {
  const db = new DatabaseSync(path)
  try { edit(db) } finally { db.close() }
}
function snapshot(root) {
  return readdirSync(root,{recursive:true}).sort().map(name => {
    const file = join(root,name), s = statSync(file)
    return [name,s.ino,s.mtimeMs,s.isFile() && sha(readFileSync(file))]
  })
}

test('bundled NDJSON worker only reads the selected directory and returns structured single and batch wires', t => {
  const {dir,root,last,ids} = fixture(t)
  const before = snapshot(root)
  const output = join(dir,'reader-worker.cjs')
  buildSync({
    entryPoints:[fileURLToPath(new URL('./worker.mjs',import.meta.url))], platform:'node', target:'node22.13',
    outfile:output, bundle:true, format:'cjs',
  })
  const batch = [
    { method:'data.stats' }, { method:'data.latestReports' }, { method:'data.localReports' },
    { method:'data.issueCards',args:[{kind:'report',id:ids[last].brief}] }, { method:'runs.calendar' },
    { method:'research.dailyEntries',args:[last] },
    { method:'research.judgment',args:['reading-resume',1,'B-'+last+'-1'] },
    { method:'research.judgment',args:['reading-resume',null,'B-'+last+'-1'] },
    { method:'research.question',args:['q-20261224-1','B-'+last+'-1'] },
  ]
  const request = (id,method,...args) => JSON.stringify({id,method,args})
  const input = [
    '{',request(1,'readerStatus'),request(2,'readerQuery',{batch}),
    request(3,'readerQuery',{method:'data.detail',args:[ids[last].threads]}),
    request(4,'syncDailyReports'),request(5,'write'),request(6,'__proto__'),
    JSON.stringify({id:7,method:'readerStatus',args:[],root:dir}),
  ].join('\n')+'\n'
  const child = spawnSync(process.execPath, [
    '--permission','--allow-fs-read='+root,'--allow-fs-read='+output,'--max-old-space-size=256',output,
  ], { env:{AGENTOS_READER_ROOT:root}, cwd:dir, input, maxBuffer:24*1024*1024, encoding:'utf8', timeout:15_000 })
  assert.equal(child.status,0,child.stderr)
  const replies = child.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(replies.length,8)
  assert.equal(replies[0].ok,false)
  assert.equal(replies[1].value.dbExists,true)
  assert.equal(replies[2].value.ok,true)
  const [stats,latest,local,cards,days,entries,pinned,current,question] = replies[2].value.wires.map(decodeStructured)
  assert.equal(stats.counts.report,149)
  assert.equal(latest.length,5)
  assert.equal(local.count,149)
  assert.ok(cards instanceof Map)
  assert.ok(Array.isArray(days))
  assert.equal(entries[0].claims[0].version,1)
  assert.equal(entries[0].claims[0].now.version,2)
  assert.equal(entries[0].questions[0].status,'partial')
  assert.equal(pinned.record.headline,'重新打开时回到上次的文稿')
  assert.equal(current.record.headline,'恢复阅读还要定位到原段落')
  assert.equal(question.title,entries[0].questions[0].title)
  assert.deepEqual(question.events.map(e=>e.status),['open','partial'])
  assert.equal(decodeStructured(replies[3].value.wire).id,ids[last].threads)
  for(const response of replies.slice(4)) assert.equal(response.ok,false)
  assert.deepEqual(snapshot(root),before)
})

test('calendar, delivery snapshots, missing report and latest-index navigation use original business fields', async t => {
  const {root,query,last,ids} = fixture(t)
  const library = new Library(root)
  const rows = calendar(library,new Date('2026-12-24T19:00:00+08:00'))
  library.close()
  const byDate = new Map(rows.map(row => [row.date,row]))
  assert.equal(byDate.get(last).state,'准时')
  assert.equal(byDate.get('2026-12-05').state,'未核时')
  assert.equal(byDate.get('2026-12-13').state,'已补齐')
  assert.deepEqual(byDate.get('2026-12-21').missing,['技术日报'])
  assert.deepEqual((await query('research.dailyRun','2026-12-21')).deadline.missing,['技术日报'])
  assert.ok((await query('research.dailyRun',last)).flow.some(stage=>stage.status==='complete'))
  assert.equal((await query('research.libraryDays')).length,30)
  const bulletin = await query('research.bulletin',last)
  assert.equal(bulletin.filter(x=>x.state==='has_results').length,5)
  assert.equal((await query('research.dailyEntries',last))[0].report,ids[last].brief)
  assert.equal((await query('research.bulletin','2026-12-21')).find(x=>x.key==='tech').state,'unavailable')
  const item = await query('data.detail',ids[last].brief)
  assert.equal(item.filename,'情报日报/'+last+'.md')
  assert.equal(item.links.filter(x=>x.reason==='同期栏目 · 按日期浏览').length,4)
  const [previous,next] = await query('data.neighbours',item)
  assert.equal(previous.id,ids['2026-12-23'].brief)
  assert.equal(next,null)
  assert.equal((await query('data.recent','thread',4,''))[0].id,ids[last].thread)
  const threads = await query('data.browse','thread',{day:last,q:'上次'})
  assert.equal(threads.count,1)
  assert.equal(threads.rows[0].id,ids[last].thread)
  const thread = await query('data.detail',threads.rows[0].id)
  assert.equal(thread.md,'')
  assert.ok(thread.blocks.length)
  for (const method of ['research.experiment','research.readerExperiment','research.linkExperiment']) assert.equal(await query(method),null)
})

test('stale or mismatched receipt cannot be promoted to a verified publication',async t=>{
  const {root,query,last}=fixture(t)
  const file = join(root,'runs/delivery',last,'manifest.json')
  const data = JSON.parse(readFileSync(file,'utf8'))
  data.sources.tech.stale_cache=true
  writeFileSync(file,JSON.stringify(data))
  const rows=await query('research.bulletin',last)
  assert.equal(rows.find(x=>x.key==='tech').state,'archive')
  assert.equal(rows.find(x=>x.key==='tech').summary,'')
  assert.equal(rows.find(x=>x.key==='threads').state,'archive')
  assert.equal(rows.find(x=>x.key==='brief').state,'has_results')
  dbEdit(join(root,readerFile),db=>db.prepare("UPDATE item SET payload=json_set(payload,'$.md','新版本') WHERE grp='情报日报' AND day=?").run(last))
  assert.equal((await query('research.bulletin',last))[0].state,'archive')
  assert.deepEqual(await query('research.dailyEntries',last),[])
})

test('archive filters, pagination, exact series navigation, local draft links and EN exclusions',async t=>{
  const {root,query,last,ids}=fixture(t)
  dbEdit(join(root,readerFile),db=>{
    db.prepare("INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)").run('report-en','report','技术日报','English','EN',last,0,'EN',
      JSON.stringify({filename:'技术日报/Signal/EN/'+last+'.md',md:'hidden'}))
  })
  const all=await query('data.browse','report',{})
  assert.equal(all.count,149)
  assert.equal(all.pages,7)
  assert.equal(all.groups.length,5)
  assert.equal(all.periods.length,30)
  assert.equal(all.rows.length,24)
  assert.equal((await query('data.browse','report',{page:'100'})).rows.length,5)
  assert.equal((await query('data.browse','report',{day:'2026-12-21',group:'技术日报'})).count,0)
  assert.equal((await query('data.browse','report',{day:last,group:'今日主线',q:'上次'})).rows[0].id,ids[last].threads)
  assert.equal((await query('data.latestReports')).some(x=>x.id==='report-en'),false)
  assert.equal(await query('data.detail','report-en'),null)
  const base=join(root,'daily-reports')
  mkdirSync(join(base,'今日主线/EN'))
  writeFileSync(join(base,'今日主线/EN',last+'.md'),'English')
  writeFileSync(join(base,'今日主线',last+'.md'),'# 预览\n\n[同期](../技术日报/'+last+'.md)')
  const local=await query('data.localReports')
  assert.equal(local.count,149)
  assert.equal(local.links['../技术日报/'+last+'.md'],'技术日报/'+last+'.md')
  const missing=await query('data.localReports','技术日报','技术日报/2099-01-01.md')
  assert.ok(missing.error)
  assert.equal(missing.groups.length,5)
  assert.equal(missing.issues.length,29)
})

test('binding a runs or daily-reports subfolder never discovers its parent or grants access to siblings',async t=>{
  const {root,last,ids}=fixture(t)
  const local=client(join(root,'daily-reports')), runs=client(join(root,'runs'))
  assert.equal((await local('data.stats')).localOnly,true)
  assert.equal((await local('data.localReports')).count,149)
  assert.deepEqual(await local('data.latestReports'),[])
  assert.deepEqual(await local('runs.calendar'),[])
  assert.equal(await local('data.detail',ids[last].brief),null)
  assert.equal((await runs('data.stats')).runsOnly,true)
  assert.equal((await runs('data.localReports')).count,0)
  assert.equal((await runs('research.dailyRun',last)).deadline.date,last)
  assert.deepEqual(await runs('data.latestReports'),[])
  for (const input of [undefined,'','relative','..']) {
    const api = createReader(input)
    assert.equal(api.readerStatus().ok,false)
    assert.equal((await api.readerQuery({method:'data.stats'})).unavailable,true)
  }
})

test('root, ancestor, alias and sidecar checks deny redirection and do not expose source bytes',async t=>{
  const {root,query,dir,last}=fixture(t)
  const secret = join(dir,'backup.md')
  writeFileSync(secret,'fixture-only')
  const docs=join(root,'daily-reports','技术日报')
  for (const [name,make] of [['2099-01-01.md',symlinkSync],['2099-01-02.md',linkSync]]) make(secret,join(docs,name))
  symlinkSync(dir,join(docs,'follow'))
  for(const issue of ['技术日报/2099-01-01.md','技术日报/2099-01-02.md','技术日报/follow/backup.md','../../backup.md',secret]){
    const denied=await query('data.localReports','',issue)
    assert.ok(denied.error)
    assert.equal(denied.md,undefined)
  }
  const api=createReader(root)
  for(const invalid of [{method:'constructor'},{method:'__proto__'},{method:'save'},{method:'data.detail',args:{}},
    {method:'data.localReports',root:dir},{method:'runs.calendar',batch:[{method:'data.latestReports'}]},
    {batch:[{method:'data.stats'},{method:'readerApi'}]},{batch:[]},{batch:Array(33).fill({method:'data.stats'})}]){
    assert.equal((await api.readerQuery(invalid)).status,400)
  }
  symlinkSync(secret,join(root,readerFile)+'-wal')
  assert.equal((await api.readerQuery({method:'data.stats'})).ok,false)
  const real=join(root,'daily-reports'), moved=join(dir,'elsewhere')
  renameSync(real,moved)
  symlinkSync(moved,real)
  assert.equal((await query('data.localReports','今日主线','今日主线/'+last+'.md')).count,0)
  symlinkSync(root,join(dir,'alias'))
  assert.equal(createReader(join(dir,'alias')).readerStatus().rootExists,false)
})


test('registered originals require a matching path token and full digest, links share only revalidated files',async t=>{
  const {root,query,last,ids}=fixture(t)
  const {brief,tech}=ids[last]
  const body='第一段背景。\n用来检查精确行号的第二段原文。\n'
  const digest=sha(body)
  const path='raw/bodies/'+last+'/0123456789abcdef-'+digest.slice(0,16)+'.md'
  mkdirSync(dirname(join(root,path)),{recursive:true})
  writeFileSync(join(root,path),body)
  dbEdit(join(root,readerFile),db=>{
    db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(path,digest,'body')
    for (const id of [brief,tech]) db.prepare('INSERT INTO source VALUES(?,?)').run(id,path)
  })
  assert.deepEqual(await query('data.sourceFiles',brief),[path])
  assert.equal((await query('research.readingMaterials',brief))[0].sha256,digest)
  const ref=sha(path).slice(0,20)
  assert.equal((await query('research.readingMaterials',brief))[0].ref,ref)
  assert.equal((await query('data.originalDocument',brief,{ref,digest})).body,body)
  const selected=await query('data.originalDocument',brief,{ref,sha:digest,at:'2'})
  assert.equal(selected.body,body)
  assert.equal(selected.ranges[0].line,2)
  for(const choice of [{n:'0'},{ref,sha:digest,at:'5'},{ref,digest:'a'.repeat(64)},{ref:path}]) {
    assert.equal(await query('data.originalDocument',brief,choice),null)
  }
  const target={space:'read',id:brief}
  const result=await query('links.related',target,'primary')
  assert.equal(result.known.find(r=>r.pin.id===tech).group,'source')
  writeFileSync(join(root,path),body+'修改')
  assert.equal(await query('data.originalDocument',brief,{ref}),null)
  assert.deepEqual((await query('links.related',target,'primary')).known,[])
})

test('saved citations detect edits and moved IDs, preserve quotations separately, and respect disabled external catalogs',async t=>{
  const {root,query,last,ids}=fixture(t)
  const id=ids[last].threads
  dbEdit(join(root,readerFile),db=>{
    db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)').run('note-local','note','想法','测试书','摘录',last,500,'测试书',
      JSON.stringify({blocks:[{title:'第三章',quote:'此处是原始引用。',body:'作者'},{title:'我的想法',body:'此处是个人批注。'}]}))
  })
  const [saved,note,missing]=await query('links.resolve',[{space:'read',id},{space:'read',id:'note-local'},{space:'read',id:'missing'}])
  assert.equal(saved.status,'ok')
  assert.equal(saved.pin.hash,(await query('data.detail',id)).linkHash)
  assert.equal(note.passages[0].label,'书中原文')
  assert.equal(note.passages[1].label,'我的想法')
  assert.equal(note.pin.excerpt,'此处是原始引用。')
  assert.equal(missing.status,'missing')
  assert.equal((await query('links.search','测试书','reader'))[0].id,'note-local')
  assert.deepEqual(await query('links.search','发明','entity'),[])
  assert.deepEqual(await query('links.search','图谱','paper'),[])
  assert.equal((await query('links.resolve',[{space:'paper',id:'10.0000/test'}]))[0].status,'missing')
  assert.equal((await query('links.related',note.pin)).status,'ok')
  dbEdit(join(root,readerFile),db=>{
    db.prepare('UPDATE item SET id=? WHERE id=?').run('report-renamed',id)
    db.prepare('UPDATE item SET lead=? WHERE id=?').run('另一条摘录','note-local')
  })
  const [moved,changed]=await query('links.resolve',[saved.pin,note.pin])
  assert.equal(moved.status,'moved')
  assert.equal(moved.pin.id,'report-renamed')
  assert.equal(changed.status,'changed')
})

test('paper references use the exact local DOI and author list and cannot select a sibling atlas',async t=>{
  const {root,dir,query}=fixture(t)
  const path=join(dir,'new-hci/data/atlas.sqlite')
  mkdirSync(dirname(path),{recursive:true})
  dbEdit(path,db=>{
    db.exec('CREATE TABLE papers(id INTEGER, doi TEXT, title TEXT, en TEXT, venue TEXT, year INTEGER, authorText TEXT)')
    db.prepare('INSERT INTO papers VALUES(?,?,?,?,?,?,?)').run(1,'10.1234/local','本地论文','Local paper','CHI',2026,'["Author"]')
  })
  const target={space:'paper',id:'10.1234/local',authors:['Author'],day:'2026',venue:'CHI'}
  assert.equal((await query('links.resolve',[target]))[0].status,'missing')
  renameSync(join(dir,'new-hci'),join(root,'new-hci'))
  assert.equal((await query('links.resolve',[target]))[0].status,'ok')
  assert.equal((await query('links.resolve',[{...target,authors:['Another']}]))[0].status,'changed')
  const hits=await query('links.search','local','paper')
  assert.equal(hits.length,1)
  assert.equal(hits[0].title,'Local paper')
  dbEdit(join(root,'new-hci/data/atlas.sqlite'),db=>db.exec('INSERT INTO papers SELECT * FROM papers'))
  assert.equal((await query('links.resolve',[target]))[0].status,'ambiguous')
})

test('active WAL requires a validated host copy and does not change a single byte of live shared memory',async t=>{
  const {dir,root,query,last,ids}=fixture(t)
  const file=join(root,readerFile)
  dbEdit(file,db=>db.exec('PRAGMA journal_mode=WAL'))
  const before=snapshot(root)
  assert.equal((await query('data.latestReports')).length,5)
  assert.deepEqual(snapshot(root),before)
  const writer=new DatabaseSync(file)
  try{
    writer.exec('PRAGMA wal_autocheckpoint=0')
    writer.prepare('UPDATE item SET title=? WHERE id=?').run('仍在日志内',ids[last].brief)
    const live=snapshot(root)
    const request={method:'data.detail',args:[ids[last].brief]}
    assert.equal((await createReader(root).readerQuery(request)).status,503)
    const images=join(dir,'images')
    const copy=join(images,readerFile)
    mkdirSync(dirname(copy),{recursive:true})
    const stamps=['','-wal'].map(suffix=>{
      copyFileSync(file+suffix,copy+suffix)
      const stat=statSync(file+suffix)
      return [stat.dev,stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs]
    })
    assert.equal((await createReader(root,images).readerQuery(request)).status,503)
    writeFileSync(join(images,'source.json'),JSON.stringify({[readerFile]:stamps}))
    assert.equal((await client(root,images)('data.detail',ids[last].brief)).title,'仍在日志内')
    assert.deepEqual(snapshot(root),live)
    writer.prepare('UPDATE item SET title=? WHERE id=?').run('下一次更新',ids[last].brief)
    assert.equal((await createReader(root,images).readerQuery(request)).status,503)
  } finally { writer.close() }
  const runDb = join(root,runsFile)
  renameSync(runDb,runDb+'-moved')
  symlinkSync(runDb+'-moved',runDb)
  assert.deepEqual(await query('runs.calendar'),[])
  unlinkSync(runDb)
  renameSync(runDb+'-moved',runDb)
})


test('report card anchors and identical web destinations are resolved in both reading directions', async t=>{
  const {root,query,last,ids}=fixture(t)
  const issue=ids[last].product
  const url='https://example.invalid/owned-fixture'
  dbEdit(join(root,readerFile),db=>{
    const insert=db.prepare('INSERT INTO item VALUES (?,?,?,?,?,?,?,?,?)')
    insert.run('product-fixture','product','产品卡','这个已核对的产品','简介',last,8,'产品',JSON.stringify({blocks:[{url}]}))
    insert.run('story-fixture','story','选题','产品选题','简介',last,9,'选题',JSON.stringify({blocks:[]}))
    db.prepare('INSERT INTO edge VALUES (?,?,?,?)').run('story-fixture','product-fixture','已关联',50)
    db.prepare('INSERT INTO report_card VALUES (?,?,?,?,?)').run(issue,'product-fixture','〔P:fixture〕','day',1)
    db.prepare("UPDATE item SET payload=json_set(payload,'$.md',?) WHERE id=?").run('来源 [目标]('+url+')',issue)
  })
  const x = await query('data.detail',issue)
  const cards = await query('data.issueCards',x)
  assert.equal(cards.get('〔P:fixture〕').anchor,'cite-product-fixture')
  const ref={id:'product-fixture',kind:'product',day:last}
  assert.equal((await query('data.citedBy',ref))[0].id,issue)
  assert.deepEqual(await query('data.mentionedLater',ref),[])
  const links=await query('data.sameWebpage',x)
  assert.equal(links[0].pitch.id,'story-fixture')
  assert.equal((await query('data.sameWebpage',{id:'story-fixture',kind:'story',day:last}))[0].issue.id,issue)
})

test('a live run-statistics database bound as runs uses a subtree-local snapshot name',async t=>{
  const {dir,root,last}=fixture(t)
  const subtree=join(root,'runs'), file='schedule/run-stats.sqlite'
  const image=join(dir,'images')
  mkdirSync(join(image,'schedule'),{recursive:true})
  const writer = new DatabaseSync(join(subtree,file))
  try {
    writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0')
    writer.prepare('UPDATE daily SET updated=? WHERE day=?').run('from-wal',last)
    const raw=snapshot(subtree)
    const stamps=['','-wal'].map(suffix=>{
      copyFileSync(join(subtree,file+suffix),join(image,file+suffix))
      const stat=statSync(join(subtree,file+suffix))
      return [stat.dev,stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs]
    })
    writeFileSync(join(image,'source.json'),JSON.stringify({[file]:stamps}))
    const library=new Library(subtree,image)
    try {
      const byDate=calendar(library,new Date('2026-12-24T19:00:00+08:00'))
      assert.equal(byDate.find(d=>d.date===last).updated,'from-wal')
    } finally { library.close() }
    assert.deepEqual(snapshot(subtree),raw)
  } finally { writer.close() }
})


test('report archive links resolve only numeric record IDs from the granted, read-only archive', async t => {
  const {dir,root,query,ids,last} = fixture(t)
  const path = join(root,'learningOS/personal/weread/选题库/索引.sqlite')
  mkdirSync(dirname(path),{recursive:true})
  dbEdit(path,db=>{
    db.exec('CREATE TABLE records(id INTEGER PRIMARY KEY, kind TEXT, title TEXT, note TEXT, d TEXT, who TEXT, tag TEXT, quote TEXT, url TEXT, src TEXT)')
    db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      123,'摘录','历史资料样本','归档摘要','2026-12-19','测试作者','阅读','归档引文','','测试来源')
  })
  dbEdit(join(root,readerFile),db=>db.prepare(
    "UPDATE item SET payload=json_set(payload,'$.records',json(?)) WHERE id=?"
  ).run(JSON.stringify([123,'123',-1,'bad',999]),ids[last].brief))
  const before = snapshot(root)
  const report = await query('data.detail',ids[last].brief)
  assert.equal(report.materials.length,1)
  assert.equal(report.materials[0].id,'record-123')
  const article = await query('data.detail',report.materials[0].id)
  assert.equal(article.kind,'archive')
  assert.equal(article.title,'历史资料样本')
  assert.equal(article.grp,'摘录')
  assert.equal(article.day,'2026-12-19')
  assert.equal(article.lead,'归档摘要')
  assert.deepEqual({...article.blocks[0]},{title:'测试作者',body:'阅读',quote:'归档引文',url:'',meta:'测试来源'})
  assert.deepEqual(article.materials,[])
  for (const invalid of ['record-999','record-0123','record--1','record-9007199254740993','record-123 OR true','record-../../123']) {
    assert.equal(await query('data.detail',invalid),null)
  }
  assert.equal(await client(join(root,'daily-reports'))('data.detail','record-123'),null)
  assert.deepEqual(snapshot(root),before)
  const other = join(dir,'outside.sqlite')
  renameSync(path,other)
  assert.equal(await query('data.detail','record-123'),null)
  symlinkSync(other,path)
  assert.equal(await query('data.detail','record-123'),null)
  assert.deepEqual((await query('data.detail',ids[last].brief)).materials,[])
})


function traceFixture(t) {
  const data=fixture(t), {root,last,query}=data
  const id='reading-resume', qid='q-20261224-1', source='B-'+last+'-1'
  const registry=join(root,'cortexOS/index.json'), pending=join(root,'cortexOS/pending',qid+'.json')
  const version=n=>join(root,'cortexOS/judgments',id,'versions',String(n).padStart(8,'0')+'.json')
  const projection=join(root,'daily-reports/情报日报',last+'.json')
  const brief=join(root,'runs/delivery',last,'sources/brief.json')
  return {
    ...data, id,qid,source,registry,pending,version,projection,brief,
    entries:()=>query('research.dailyEntries',last),
    claim:v=>query('research.judgment',id,v,source),
    question:()=>query('research.question',qid,source),
  }
}
function changeJson(file, mutate) {
  const data=JSON.parse(readFileSync(file,'utf8'))
  mutate(data)
  writeFileSync(file,JSON.stringify(data))
}

test('a verified entry can select only its own pinned or current version and directly linked question',async t=>{
  const {query,root,id,qid,source,entries,claim,version,question,projection}=traceFixture(t)
  const [entry]=await entries()
  assert.equal(entry.id,source)
  const [earlier]=await query('research.dailyEntries','2026-12-23')
  assert.deepEqual(earlier.claims,[])
  assert.deepEqual(earlier.questions,[])
  const current=await claim(null)
  assert.equal((await claim(2)).record.statement,current.record.statement)
  assert.equal(entry.claims[0].now.title,current.record.headline)
  assert.equal((await claim(1)).record.lifecycle,'proposed')
  assert.equal((await question()).judgment,id)
  assert.equal((await question()).version,1)
  // Even a valid on-disk file is not a published version until its registry is updated.
  copyFileSync(version(2),version(3))
  changeJson(version(3),data=>{data.version=3})
  for (const invalid of [3,0,-1,1.5,'1',{},[1]]) assert.equal(await claim(invalid),null)
  for (const key of [undefined,earlier.id,source+'-extra','../'+source,[source]]) {
    assert.equal(await query('research.judgment',id,1,key),null)
    assert.equal(await query('research.question',qid,key),null)
  }
  for (const key of ['../'+id,[id],null,'unlinked']) assert.equal(await query('research.judgment',key,null,source),null)
  for (const key of ['../'+qid,[qid],null,'q-20261224-2']) assert.equal(await query('research.question',key,source),null)
  for (const dir of ['runs','daily-reports']) {
    const scoped=client(join(root,dir))
    assert.equal(await scoped('research.judgment',id,1,source),null)
    assert.equal(await scoped('research.question',qid,source),null)
  }
  changeJson(projection,data=>{data.items[0].links.judgments[0].version=3})
  assert.deepEqual(await entries(),[])
  assert.equal(await claim(null),null)
  assert.equal(await question(),null)
})

test('missing, replaced, conflicting or private research files never become substitutes for a historical judgment',async t=>{
  const {dir,version,registry,pending,claim,question,entries}=traceFixture(t)
  const offsite=join(dir,'other.json')
  renameSync(version(1),offsite)
  assert.equal(await claim(1),null)
  assert.equal((await claim(null)).version,2)
  assert.equal((await entries())[0].claims[0].version,1)
  symlinkSync(offsite,version(1))
  assert.equal(await claim(1),null)
  unlinkSync(version(1))
  linkSync(offsite,version(1))
  assert.equal(await claim(1),null)
  unlinkSync(version(1))
  renameSync(offsite,version(1))
  changeJson(version(1),data=>{data.record.meta={visibility:'private'}})
  assert.equal(await claim(1),null)
  assert.equal((await claim(null)).version,2)
  const original=readFileSync(registry)
  changeJson(registry,data=>{data.judgments[0].statement='stale'})
  assert.equal(await claim(null),null)
  assert.deepEqual((await entries())[0].claims,[])
  writeFileSync(registry,original)
  changeJson(registry,data=>{data.judgments.push({...data.judgments[0],version:1})})
  assert.equal(await claim(null),null)
  writeFileSync(registry,original)
  changeJson(version(2),data=>{data.record.revision.reason='context/关注.md'})
  assert.equal(await claim(null),null)
  assert.deepEqual((await entries())[0].claims,[])
  assert.equal((await question()).status,'partial')
  changeJson(pending,data=>{data.metadata={private:true}})
  assert.deepEqual((await entries())[0].questions,[])
  assert.equal(await question(),null)
  unlinkSync(pending)
  assert.equal(await question(),null)
})

test('question progress preserves chronological rounds and outstanding facets without disclosing raw queries or evidence',async t=>{
  const {pending,question,entries,version,claim}=traceFixture(t)
  changeJson(pending,data=>{
    data.query='RAW_SEARCH_EXPRESSION'
    data.round=2
    data.remaining=''
    data.facets=[{id:'F1',text:'已改版的原文',status:'partial',remaining:'核对改写前后的段落',
      evidence:[{path:'raw/bodies/example.md',quote:'RAW_FACET_QUOTE'}]}]
    data.events.push({at:'2026-12-24T17:20:00Z',kind:'reopen',status:'open',note:'再核对',
      evidence:[{path:'raw/bodies/example.md',quote:'RAW_EVENT_QUOTE'}]})
    data.events.push({at:'2026-12-25T09:00:00+08:00',kind:'progress',status:'partial',note:'补充核对'})
    data.events.push({at:'2026-12-25T10:00:00+08:00',kind:'progress',note:'RAW_PRIVATE_NOTE',private:true})
    data.events.reverse()
  })
  const record=await question()
  assert.equal(record.query,true)
  assert.equal(record.day,'2026-12-25')
  assert.equal(record.round,2)
  assert.equal(record.roundSince,'2026-12-25')
  assert.deepEqual(record.events.map(v=>v.round),[1,1,2,2])
  assert.equal(record.facets[0].evidenceCount,1)
  assert.equal(record.facetStats.requiredUnresolved,1)
  assert.equal(record.remaining,'F1: 核对改写前后的段落')
  assert.doesNotMatch(JSON.stringify(record),/RAW_|raw\/bodies/)
  assert.equal((await entries())[0].questions[0].day,record.day)
  changeJson(version(1),data=>{data.record.references=[{path:'RAW_PATH',quote:'RAW_QUOTE'}]})
  assert.doesNotMatch(JSON.stringify(await claim(1)),/RAW_/)
  changeJson(pending,data=>{data.origin.entry='B-2026-12-24-2'})
  assert.equal(await question(),null)
  assert.deepEqual((await entries())[0].questions,[])
})

test('a malformed projection cannot inject paths or arbitrary JSON into verified links',async t=>{
  const {projection,brief,entries,claim,question,id,qid,query,last}=traceFixture(t)
  changeJson(projection,data=>{
    const links=data.items[0].links
    links.judgments=[{id:[id],version:1},{id:'../'+id,version:1},{id,version:'1'},{id,version:1,raw:'RAW_OBJECT'}]
    links.pending=[[qid],'../../'+qid,qid]
  })
  changeJson(brief,data=>{data.published.inputs.projection_sha=sha(readFileSync(projection))})
  const [e]=await entries()
  assert.equal(e.claims.length,1)
  assert.equal(e.questions.length,1)
  assert.doesNotMatch(JSON.stringify(await query('research.bulletin',last)),/RAW_OBJECT/)
  assert.equal((await claim(1)).version,1)
  assert.equal((await question()).id,qid)
  changeJson(brief,data=>{data.published.checked=false})
  assert.deepEqual(await entries(),[])
  assert.equal(await claim(1),null)
  assert.equal(await question(),null)
})

test('the entire batch retries if linked progress changes between its summary and detail reads',async t=>{
  const {root,pending,source,qid,last}=traceFixture(t)
  const batch=[{method:'research.dailyEntries',args:[last]},{method:'research.question',args:[qid,source]}]
  const result=createReader(root).readerQuery({batch})
  // The first synchronous query has completed. The next query resumes in a microtask.
  changeJson(pending,data=>{
    data.status='answered'
    data.events.push({at:'2026-12-25T00:10:00+08:00',kind:'resolve',status:'answered',note:'已复核'})
  })
  const response=await result
  assert.equal(response.ok,true)
  const [[entry],detail]=response.wires.map(decodeStructured)
  assert.equal(detail.status,'answered')
  assert.equal(entry.questions[0].status,detail.status)
  assert.equal(entry.questions[0].day,detail.day)
})

test('excessive research fan-out fails explicitly before opening the linked records',async t=>{
  const {root,projection,brief,last}=traceFixture(t)
  changeJson(projection,data=>{
    data.items[0].links.pending=Array.from({length:513},(_,i)=>'q-20261224-'+i)
  })
  changeJson(brief,data=>{data.published.inputs.projection_sha=sha(readFileSync(projection))})
  const result=await createReader(root).readerQuery({method:'research.dailyEntries',args:[last]})
  assert.equal(result.ok,false)
  assert.equal(result.status,413)
  assert.equal(result.wire,undefined)
})
