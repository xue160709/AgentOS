import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Library, sha } from '../library.mjs'
import { statusQueries } from './status.mjs'

const key = path => sha(path).slice(0,16)
const week = '2026-W51', packetId = sha('batch'), factId = sha('fact')
const text = '# 标题\r\n证据🌲原文。\n'
const path = 'raw/bodies/2026-12-15/0123456789abcdef-'+sha(text).slice(0,16)+'.md'
function setup(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'status-check-'))
  const lib = new Library(root)
  t.after(() => { lib.close(); rmSync(root, { recursive:true, force:true }) })
  const write = (file, value) => {
    mkdirSync(dirname(join(root,file)), {recursive:true})
    writeFileSync(join(root,file), typeof value === 'string' ? value : JSON.stringify(value))
  }
  const dbPath = join(root,'learningOS/personal/weread/阅读站.sqlite')
  mkdirSync(dirname(dbPath), {recursive:true})
  const db = new DatabaseSync(dbPath)
  try {
    db.exec("CREATE TABLE item(id TEXT, kind TEXT, grp TEXT, payload TEXT); CREATE TABLE edge(a TEXT,b TEXT,reason TEXT,weight INTEGER); CREATE TABLE source(id TEXT,path TEXT); CREATE TABLE source_file(path TEXT,sha256 TEXT,proof TEXT);")
    for (const id of ['report-a','report-b','note-a','judgment-test','future-01','topic-a','topic-b']) {
      db.prepare('INSERT INTO item VALUES(?,?,?,?)').run(id,id.split('-')[0],'','{}')
    }
    for (const id of ['report-a','note-a','orphan']) db.prepare('INSERT INTO source VALUES(?,?)').run(id,path)
    db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(path,sha(text),'body')
    db.exec("INSERT INTO edge VALUES('topic-a','judgment-test','正文关联',80),('topic-b','judgment-test','关键词候选',30)")
  } finally { db.close() }
  write(path,text)
  const h = statusQueries(lib)
  return { root, write, lib, sources:h['columnStatus.sources'], previews:h['columnStatus.previews'], read:h['columnStatus.boundSource'], weeks:h['columnStatus.audit'], detail:h['columnStatus.fact'], innovation:h['columnStatus.innovation'] }
}

test('只按当前页面登记的唯一键核对完整文件摘要，缺失、变动、替换与越权均不泄露正文', t => {
  const { read,sources,write,root,previews } = setup(t)
  const [entry] = sources('report-a')
  assert.equal(entry.key,key(path))
  assert.deepEqual(previews('report-a',[entry.key]),[{key:entry.key,title:'标题',status:'verified'}])
  assert.deepEqual(previews('report-b',[entry.key]),[])
  assert.deepEqual(previews('report-a',[entry.key,entry.key]),[])
  assert.deepEqual(previews('report-a',Array.from({length:11},(_,i)=>key('part'+i))),[])
  assert.equal(read('report-a',entry.key).sha256,sha(text))
  assert.equal(read('report-a',entry.key).content,text.replace(/\r\n/g,'\n'))
  for (const id of ['report-b','note-a','orphan','../report-a','']) assert.equal(read(id,entry.key),null)
  for (const k of [path,'../raw', [entry.key], entry.key+'0']) assert.equal(read('report-a',k),null)
  write(path,'已换入的内容')
  const changed=read('report-a',entry.key)
  assert.equal(changed.status,'drifted')
  assert.equal(previews('report-a',[entry.key])[0].status,'drifted')
  assert.ok(!JSON.stringify(previews('report-a',[entry.key])).includes('已换入的内容'))
  assert.equal(changed.sha256,sha('已换入的内容'))
  assert.ok(!JSON.stringify(changed).includes('已换入的内容'))
  rmSync(join(root,path))
  assert.equal(read('report-a',entry.key).status,'missing')
  write('other.md',text)
  symlinkSync(join(root,'other.md'),join(root,path))
  assert.equal(read('report-a',entry.key).status,'missing')
  const isolated = new Library(join(root,'runs'))
  try { assert.deepEqual(statusQueries(isolated)['columnStatus.sources']('report-a'),[]) }
  finally { isolated.close() }
})

test('判断只用精确链接、索引版本与具体证据，关键词候选及无关引用不透传', t => {
  const { read,sources,write }=setup(t)
  const file='wiki/sources/2026/12/15/原件.md'
  const ref={id:'r1',path:file,sha256:sha(text),quote:'证据🌲原文。'}
  const row={id:'test',version:1,type:'future_assumption',saved_at:'2026-12-15T12:00:00+08:00'}
  write(file,text)
  write('cortexOS/index.json',{judgments:[row]})
  write('futureOS/F-01-明确关联.md','# F-01 明确关联')
  const save=(refs,rid='test')=>write('cortexOS/judgments/test/versions/00000001.json',{
    ...row,record:{id:rid,statement:'已登记的判断',type:'future_assumption',references:refs,evidence:[{ref:'r1'}],links:{future:'futureOS/F-01-明确关联.md'}}
  })
  save([ref,{...ref,id:'r2',path:'wiki/sources/unused.md'}])
  assert.deepEqual(sources('topic-a').map(x=>x.key),[key(file)])
  assert.deepEqual(sources('topic-b'),[])
  assert.equal(read('judgment-test',key(file)).quote,ref.quote)
  assert.equal(read('future-01',key(file)).status,'verified')
  save([{...ref,quote:'不存在的引文'}])
  assert.equal(read('topic-a',key(file)).status,'drifted')
  assert.ok(!read('topic-a',key(file)).content)
  save([{...ref,path:'context/private.md'}])
  assert.deepEqual(sources('topic-a'),[])
  save([ref], null)
  assert.deepEqual(sources('topic-a'),[])
  write('cortexOS/judgments/test/versions/00000001.json',{...row,record:{
    statement:'已登记的判断',type:'future_assumption',references:[ref],evidence:[{ref:'r1'}],links:{future:'futureOS/F-01-明确关联.md'}
  }})
  assert.equal(read('future-01',key(file)).status,'verified')
  save([ref], 'another')
  assert.deepEqual(sources('topic-a'),[])
  save([ref])
  write('cortexOS/index.json',{judgments:[row,row]})
  assert.deepEqual(sources('topic-a'),[])
})

test('抽查按真实周次、包、事实与字符范围定位，多组交集去重，失配不返回证据', t => {
  const { write,weeks,detail }=setup(t)
  const source={path,file_sha256:sha(text),start:5,end:10}
  const item={fact_id:factId,lane:'ingest',statement:'样本',sources:[source],status:'unchecked'}
  const packet={week,schema_version:1,status:'partial',random:[item],high_risk:[{...item,issues:[{message:'提醒'}]}],packet_id:packetId,population:3}
  const file='runs/pipeline/periodic/'+week+'/quality/facts.json'
  write(file,packet)
  const board=weeks()
  assert.equal(board.packet.week,week)
  assert.equal(board.packet.rows.length,1)
  assert.deepEqual(board.packet.rows[0].groups,['random','high_risk'])
  assert.deepEqual(board.packet.rows[0].issues,['提醒'])
  assert.equal(detail(week,sha('other'),factId),null)
  assert.equal(detail('../bad',packetId,factId),null)
  const verified=detail(week,packetId,factId)
  assert.equal(verified.sources[0].excerpt,'证据🌲原文')
  assert.equal(verified.sources[0].line,2)
  assert.deepEqual(verified.allowed,['pass','error','insufficient'])
  write(path,'替换内容')
  const changed=detail(week,packetId,factId)
  assert.deepEqual(changed.allowed,['insufficient'])
  assert.notEqual(changed.fingerprint,verified.fingerprint)
  assert.ok(!JSON.stringify(changed).includes('替换内容'))
  write(file,{...packet,high_risk:[{...item,statement:'同号异文'}]})
  assert.deepEqual(detail(week,packetId,factId).allowed,[])
  assert.equal(detail(week,packetId,factId).sources.length,0)
})

test('试取样独立身份只读，正式包缺损不可默默替换，创新编选只读同日记录', t=>{
  const {write,weeks,detail,innovation}=setup(t)
  const item={fact_id:factId,lane:'wiki',statement:'抽查',sources:[]}
  const packet={week,schema_version:1,status:'complete',random:[item],high_risk:[],packet_id:packetId}
  write('runs/fact-quality/preview/'+week+'/facts.json',packet)
  const preview=weeks().packet
  assert.ok(preview.preview)
  assert.notEqual(preview.id,packetId)
  assert.deepEqual(detail(week,preview.id,factId).allowed,[])
  write('runs/pipeline/periodic/'+week+'/quality/facts.json',{...packet,week:'2026-W52'})
  assert.equal(weeks().packet,null)
  write('runs/schedule/innovation/2026-12-22.json',{day:'2026-12-21',state:'accepted'})
  assert.equal(innovation(),null)
  write('runs/schedule/innovation/2026-12-22.json',{day:'2026-12-22',state:'accepted',count:2,private_text:'私密内容'})
  assert.equal(innovation().count,2)
  assert.ok(!JSON.stringify(innovation()).includes('私密内容'))
})

test('同日、按日期、私密或编号不一致的间接关系不能授权原件或预览', t=>{
  const {write,root,read,previews,sources}=setup(t)
  const file='wiki/sources/2026/12/15/凭据.md'
  const ref={id:'r1',path:file,sha256:sha(text),quote:'证据🌲原文。'}
  const db=new DatabaseSync(join(root,'learningOS/personal/weread/阅读站.sqlite'))
  const rows=[]
  const forbidden=['tech-weight','tech-today','tech-date','tech-keyword','tech-private','tech-conflict',
    'tech-invalid','tech-wrong-kind','tech-wrong-id','tech-future','tech-privacy','tech-hidden-link','tech-ambiguous']
  try {
    const put=(id,kind,payload)=>db.prepare('INSERT INTO item VALUES(?,?,?,?)')
      .run(id,kind,'',typeof payload==='string' ? payload : JSON.stringify(payload))
    const edge=db.prepare('INSERT INTO edge VALUES(?,?,?,?)')
    for (const id of [...forbidden,'tech-valid','tech-same-plus-real']) put(id,'tech',{})
    edge.run('tech-weight','judgment-test','正文关联',10)
    edge.run('judgment-test','tech-today','当天需求卡',80)
    edge.run('judgment-test','tech-date','同期栏目 · 按日期浏览',90)
    edge.run('tech-keyword','judgment-test',' 关键词候选 · 摘要',50)
    edge.run('tech-valid','judgment-test','正文提及判断 · 打开当前版',80)
    edge.run('tech-same-plus-real','judgment-test','当天需求卡',10)
    edge.run('judgment-test','tech-same-plus-real','正文关联',80)
    edge.run('tech-future','future-01','当日同题',80)
    for (const [name,payload] of [
      ['private',{meta:{visibility:'private'}}],['conflict',{code:'other'}],['invalid','{'],
      ['wrong-kind',{kind:'tech'}],['wrong-id',{id:'judgment-other'}],['privacy',{privacy:'private_only'}],
      ['hidden-link',{}],['ambiguous',{}],
    ]) {
      put('judgment-'+name,'judgment',payload)
      if (name==='ambiguous') put('judgment-'+name,'judgment',{private:true})
      edge.run('tech-'+name,'judgment-'+name,'正文关联',80)
    }
  } finally {db.close()}
  write(file,text)
  write('futureOS/F-01-明确关联.md','# F-01 明确关联')
  for(const id of ['test','private','conflict','invalid','wrong-kind','wrong-id','privacy','hidden-link','ambiguous']) {
    const row={id,version:1,type:'future_assumption'}
    rows.push(row)
    write('cortexOS/judgments/'+id+'/versions/00000001.json',{...row,saved_at:'2026-12-15T12:00:00+08:00',
      record:{id,statement:'已登记的判断',type:row.type,references:[ref],evidence:[{ref:'r1'}],
        links:id==='test'?{future:'futureOS/F-01-明确关联.md'}:id==='hidden-link'?{private:true}:{}}})
  }
  write('cortexOS/index.json',{judgments:rows})
  assert.deepEqual(forbidden.filter(id=>sources(id).length),[])
  for (const id of [...forbidden,'judgment-conflict','judgment-private','judgment-wrong-kind','judgment-wrong-id','judgment-hidden-link']) {
    assert.deepEqual(previews(id,[key(file)]),[],id)
    assert.equal(read(id,key(file)),null,id)
  }
  for (const id of ['tech-valid','tech-same-plus-real','judgment-test','future-01']) {
    assert.equal(read(id,key(file)).status,'verified',id)
  }
})
