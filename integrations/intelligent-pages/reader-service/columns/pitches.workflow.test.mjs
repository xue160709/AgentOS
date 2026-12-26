import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { sha, today } from '../library.mjs'
import { pitchQueries } from './pitches.mjs'

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE item (id TEXT PRIMARY KEY,kind TEXT,grp TEXT,title TEXT,lead TEXT,day TEXT,ord INTEGER,payload TEXT);
    CREATE TABLE source (id TEXT,path TEXT);
    CREATE TABLE source_file (path TEXT PRIMARY KEY,sha256 TEXT,proof TEXT);
  `)
  const events = [], packets = {}
  const add = (id, kind, payload = {}, grp = '写作', day = today()) =>
    db.prepare('INSERT INTO item VALUES(?,?,?,?,?,?,?,?)').run(
      id, kind, grp, '议题 ' + id, '引言 ' + id, day, 1, JSON.stringify(payload))
  const library = {
    book: () => db,
    bytes: name => {
      if (name.endsWith('/receipts.jsonl')) return events.map(({event_id}) => JSON.stringify({event_id,status:'applied'})).join('\n')
      assert.ok(name.endsWith('/events.jsonl'))
      return events.map(e => JSON.stringify(e)).join('\n')
    },
    json: name => name.endsWith('备料.json') ? { packets } : null
  }
  const api = pitchQueries(library)
  return { add, db, events, packets, browse: api['columnPitches.browse'], item: api['columnPitches.item'] }
}

test('选题按本地最新操作重排全部候选，能撤销、回退同源和恢复跨页备料', t => {
  const { add, browse, events } = fixture(t)
  for (let i = 0; i < 30; i++) add('topic-' + i, 'topic')
  add('pitch-' + today() + '-topic-0', 'topic')
  events.push({type:'desk.set',event_id:'e1',value:{kind:'pitch',id:'topic-1',action:'no',reason:'已经写过'}})
  const local = [['topic-0','yes'],['topic-1','reset'],['topic-9','done'],['topic-8','no']]
  const result = browse({state:'selected', local, localPrep:['topic-9','topic-8','fake']})
  assert.deepEqual(result.counts, {inbox:6, pool:27, selected:1, declined:1, done:1, prep:2})
  assert.deepEqual(result.rows.map(x=>x.id), ['topic-0'])
  assert.equal(browse({state:'pool',local,q:'引言 topic-1'}).rows[0].source.pitch.reason, '已经写过')
  assert.equal(browse({state:'declined',local}).rows[0].id,'topic-8')
  assert.equal(browse({state:'done',local}).rows[0].id,'topic-9')
  assert.equal(browse({state:'pool',local:[['topic-0','reset']]}).count,30)
  assert.equal(browse({state:'pool',local:[['topic-0','__proto__']]}).count,30)
  assert.equal(browse({state:'pool',local,page:999}).page,3)
  assert.equal(browse({state:'pool',local,page:999}).rows.length,3)
  assert.equal(browse({state:'selected',local,group:'其他'}).rows.length,0)
  assert.equal(browse({state:'selected',local,day:'2000-01-01'}).rows.length,0)
  assert.equal(browse({state:'pool',local:[]}).count,30)
})

test('创新反馈绑定实际版本，来源备料仅凭生效事件和登记摘要构造原件链接', t => {
  const { add, item, db, events, packets, browse } = fixture(t)
  const id = 'innovation-0123456789abcdefabcd'
  add(id,'innovation',{ revision:'r2', blocks:[{title:'依据',quote:'这是一条引文',secret:'不可外带'}] })
  add('report-a','report')
  add('report-b','report')
  const digest = sha('原文')
  const path = 'raw/bodies/' + today() + '/123456789abcdef0-' + digest.slice(0,16) + '.md'
  db.prepare('INSERT INTO source VALUES(?,?)').run(id,path)
  db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(path,digest,'body')
  const lead = sha('后续线索')
  const leadPath = 'raw/bodies/' + today() + '/333456789abcdef0-' + lead.slice(0,16) + '.md'
  db.prepare('INSERT INTO source VALUES(?,?)').run('report-a',leadPath)
  db.prepare('INSERT INTO source_file VALUES(?,?,?)').run(leadPath,lead,'body')
  events.push(
    {type:'desk.set',event_id:'old',value:{kind:'opening',id,action:'yes',revision:'r1'}},
    {type:'desk.set',event_id:'proof',value:{kind:'proof',id,action:'miss',revision:'r2'}}
  )
  packets.proof = {counter:'检查外推', next:'去看原文', originals:[{sha:digest,link:'/private'}],
    leads:[{sha256:lead,link:'https://invalid.example/'},{sha:'abc',link:'file:///tmp/secret'}] }
  const row = item(id)
  assert.equal(row.revision, 'r2')
  assert.equal(row.source.opening.version,'r1')
  assert.equal(row.source.proof.action,'miss')
  assert.equal(row.packet.counter,'检查外推')
  assert.ok(row.originals[0].url.includes('/original/' + id + '?ref=' + sha(path).slice(0,20) + '&digest=' + digest))
  assert.equal(row.leads.length,1)
  assert.ok(row.leads[0].url.startsWith('/original/report-a?'))
  assert.ok(row.excerpts.some(x => x.text === '这是一条引文'))
  assert.doesNotMatch(JSON.stringify(row),/secret|private|invalid\.example|不可外带|raw\/bodies/)
  assert.equal(browse({state:'prep'}).rows[0].revision, 'r2')
  db.prepare('UPDATE item SET payload=? WHERE id=?').run('{"revision":"r3"}',id)
  assert.equal(item(id).packet,undefined)
  assert.equal(item(id).leads.length,0)
  assert.equal(item('report-b'),null)
  assert.equal(item('../secret'),null)
  assert.equal(item({id}),null)
})

test('非选题、错配备料和不完整来源不产生伪造原件', t => {
  const { add, events, packets, item, browse } = fixture(t)
  add('topic-1','topic')
  add('topic-2','topic')
  add('note-x','note')
  events.push({type:'desk.set',event_id:'ev',value:{kind:'pitch',id:'topic-1',action:'yes'}})
  packets.ev = {id:'topic-2',counter:'不属于此题'}
  assert.equal(item('topic-1').packet,undefined)
  assert.equal(browse({state:'prep'}).count,0)
  assert.equal(item('note-x'),null)
  assert.deepEqual(item('topic-2').originals,[])
  const unavailable = pitchQueries({book:()=>null})
  assert.equal(unavailable['columnPitches.item']('topic-1'),null)
  assert.equal(unavailable['columnPitches.browse']().available,false)
})

test('缺少读取许可的原件即使登记完整摘要也不产生链接', t => {
  const { add, events, packets, db, item } = fixture(t)
  add('topic-1','topic')
  const digest = sha('不可直接打开')
  db.prepare('INSERT INTO source VALUES(?,?)').run('topic-1','wiki/sources/memo.md')
  db.prepare('INSERT INTO source_file VALUES(?,?,?)').run('wiki/sources/memo.md',digest,'body')
  events.push({type:'desk.set',event_id:'ev',value:{kind:'pitch',id:'topic-1',action:'yes'}})
  packets.ev = {originals:[{sha:digest,link:'file:///private/memo.md'}]}
  const current = item('topic-1')
  assert.equal(current.originals.length,0)
  assert.equal(current.unresolved,1)
  assert.doesNotMatch(JSON.stringify(current), /wiki\/sources|file:\/\/\//)
})
