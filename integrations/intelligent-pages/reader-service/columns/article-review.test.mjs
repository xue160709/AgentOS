import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Library, sha } from '../library.mjs'
import { reportQueries } from '../reports.mjs'
import { articleReviewQueries } from './article-review.mjs'
import { seedReader } from '../../../../examples/project-apps/reference-fixtures/index.mjs'

const claimId = 'reading-resume'
const article = 'judgment-' + claimId
const card = 'topic-position'
const direction = 'futureOS/F-01-position.md'
const latest = 'cortexOS/judgments/' + claimId + '/versions/00000002.json'
const body = '# 阅读位置验证\n跨设备后仍能恢复原文。\r\n前提是文稿没有改动。'
const digest = sha(body)
const fixtureSource = 'raw/bodies/2026-12-23/0123456789abcdef-' + digest.slice(0,16) + '.md'

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'reader-review-')))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const { last, ids } = seedReader(root)
  const file = join(root, 'learningOS/personal/weread/阅读站.sqlite')
  const db = new DatabaseSync(file)
  const insert = db.prepare('INSERT INTO item(id,kind,grp,title,lead,day,ord,search,payload) VALUES (?,?,?,?,?,?,1,?,?)')
  const put = (id,kind,payload = {},title = id) =>
    insert.run(id,kind,'研究',title,'摘要',last,'',JSON.stringify(payload))
  put(article,'judgment',{code:claimId})
  put('future-01','future',{code:'F-01'})
  put(card,'topic')
  put('tech-keyword','tech')
  put('tech-today','tech')
  put('tech-related','tech')
  put('note-abc','note',{},'仅自己可见的笔记')
  put('topic-hidden','topic',{meta:{visibility:'private'}},'私有标题')
  put('judgment-bad','judgment',{code:claimId})
  const edge = db.prepare('INSERT INTO edge VALUES (?,?,?,?)')
  edge.run('tech-keyword',article,'关键词候选 · 恢复',30)
  edge.run(article,'tech-today','当天需求卡',10)
  edge.run(article,'tech-related','正文提及判断 · 打开当前版',80)
  edge.run(article,'topic-hidden','正文关联',80)
  edge.run(article,'note-abc','主线引用',90)
  db.prepare('INSERT INTO source VALUES (?,?)').run(card,fixtureSource)
  db.prepare('INSERT INTO source_file VALUES (?,?,?)').run(fixtureSource,digest,'body')
  db.close()
  const save = (name,value) => {
    const p = join(root,name)
    mkdirSync(dirname(p),{recursive:true})
    writeFileSync(p,typeof value === 'string' ? value : JSON.stringify(value))
  }
  const read = name => JSON.parse(readFileSync(join(root,name),'utf8'))
  const row = read(latest)
  row.record.references = [{id:'ref-1',path:fixtureSource,sha256:digest,quote:'原文。\n前提是'}]
  row.record.evidence = [{ref:'ref-1',role:'counter',reason:'文稿改动后标记会偏移'}]
  row.record.review = {last_reviewed:last,next_review:'2027-01-05',wake_event:'正文更新'}
  row.record.alternatives = [{statement:'另存稳定锚点有帮助',status:'active'}]
  save(latest,row)
  save(fixtureSource,body)
  const run = (id,hash) => {
    const library = new Library(root)
    try { return articleReviewQueries(library)['columnReview.inspect'](id,hash) }
    finally { library.close() }
  }
  return {root,file,last,brief:ids[last].brief,read,save,run}
}

test('日报严格按发布清单连接原判断和问题，区分历史、现行、复核和来源系统回应', t => {
  const {root,file,last,brief,save,run} = fixture(t)
  save('cortexOS/judgments/reading-resume/receipts/' + last + '-01.json',
    {id:claimId,date:last,seq:1,judgment_version:2,kind:'no_material_update',reason:'复核时未发现新增证据'})
  save('cortexOS/handoffs/h1.json',{id:'h1',judgment_id:claimId,judgment_version:1,status:'accepted',
    question:'跟进定位',waiting_condition:'等待下一轮文稿'})
  save('cortexOS/handoffs/h2.json',{id:'h2',judgment_id:claimId,judgment_version:42,status:'open',question:'不可用的交接'})
  const stamp = sha(readFileSync(file))
  const library = new Library(root)
  const item = reportQueries(library)['data.detail'](brief)
  library.close()
  const review = run(brief,item.linkHash)
  const [j] = review.changes_and_counters.judgments
  assert.equal(review.challenge_target,null)
  assert.equal(j.id,claimId)
  assert.deepEqual(j.history.map(v => [v.version,v.cited]),[[2,false],[1,true]])
  assert.equal(j.latest_receipt.reason,'复核时未发现新增证据')
  assert.equal(j.material_and_verdict_separated,true)
  assert.equal(review.directions_and_research.questions[0].status_zh,'部分有回应')
  assert.match(review.directions_and_research.questions[0].last,/正文未变化/)
  assert.equal(review.directions_and_research.handoffs.length,1)
  assert.equal(review.headline_focus.tone,'waiting')
  assert.equal(run(brief,'a'.repeat(64)),null)
  assert.equal(sha(readFileSync(file)),stamp)
})

test('只对已核实的正文关联给出版本，禁止关键词、同日和私有边建立判断', t => {
  const {run} = fixture(t)
  const direct = run(article)
  assert.deepEqual(direct.challenge_target,{judgment_id:claimId,version:2})
  assert.equal(direct.target_version,2)
  assert.equal(direct.relation_groups.keywordCandidates.length,1)
  assert.equal(direct.relation_groups.sameDayBrowse.length,1)
  assert.equal(direct.relation_groups.nonEmptyCitations.length,1)
  assert.doesNotMatch(JSON.stringify(direct),/私有标题|仅自己可见/)
  assert.equal(run('tech-keyword').is_substantive,false)
  assert.equal(run('tech-today').is_substantive,false)
  assert.equal(run('tech-related').summary.judgment_versions[0].version,2)
  for (const id of ['note-abc','topic-hidden','judgment-bad']) {
    const result = run(id)
    assert.equal(result.participation_allowed,false)
    assert.equal(result.summary,undefined)
  }
  assert.equal(run('../payload'),null)
  assert.equal(run('unknown'),null)
})

test('原件必须全文件摘要和引文均吻合，路径相同、过期引用、字节变化或引文漂移不生成同源判断', t => {
  const {run,save,read} = fixture(t)
  const first = run(article)
  assert.equal(first.changes_and_counters.judgments[0].counter_count,1)
  const source = first.summary.originals[0]
  assert.equal(source.status,'verified')
  assert.equal(source.href,'/read/' + article + '/source?k=' + sha(fixtureSource).slice(0,16))
  assert.equal(run(card).anchored.id,claimId)
  save(fixtureSource,body + '\n变化')
  const changed = run(article)
  assert.equal(changed.summary.originals[0].status,'drifted')
  assert.equal(changed.summary.originals[0].href,'')
  assert.equal(changed.changes_and_counters.judgments[0].counter_count,0)
  assert.equal(run(card).anchored,null)
  save(fixtureSource,body)
  const doc = read(latest)
  doc.record.stale_refs = ['ref-1']
  save(latest,doc)
  assert.equal(run(card).anchored,null)
  assert.equal(run(article).summary.originals[0].readable,false)
  doc.record.stale_refs = []
  doc.record.references[0].quote = '原文中没有的内容'
  save(latest,doc)
  assert.equal(run(card).anchored,null)
  assert.equal(run(article).summary.originals[0].readable,false)
})

test('唯一方向、任务版本、试验评估、缺口和停止决定逐项核对，拒绝相互冲突的登记', t => {
  const {run,save,read} = fixture(t)
  const live = read(latest)
  live.record.links = {future:direction}
  save(latest,live)
  save(direction,'# F-01 文稿定位\n**状态** \x60selected\x60\n## desired_future\nstatement: "找回原句"\n' +
    '## leading_indicators\n削弱信号：\n- 删除原段落\n## minimal_experiment\n请编辑回到原句')
  const mission = {version:1,record:{
    mission_id:'continue',question:'删去段落怎么办',status:'waiting',links:{future:['F-01']},references:[{path:direction}],
    next_action:{kind:'wait',waiting_for:'等待重排',wake_conditions:[{text:'作者重排全文'}]},
    validation:{status:'executed',protocol:'移动段落后复查',criteria:[{rule:'保留原文'}],
      evaluations:[{criterion_id:'one',outcome:'refuted',result:'无法还原'}]},
  }}
  save('researchOS/missions/continue/versions/00000001.json',mission)
  save('researchOS/missions/conflict/versions/00000001.json',{...mission,record:{...mission.record,
    mission_id:'conflict',links:{future:['F-02']},question:'不一致的方向'}})
  save('researchOS/objects/gap/text/versions/00000001.json',{id:'text',version:1,record:{
    blocked_refs:['future:F-01'],gap_type:'evidence',statement:'历史段落无法比较',status:'retired',retire_reason:'已更换方案'}})
  const review = run(article)
  assert.equal(review.directions_and_research.directions[0].statement,'找回原句')
  assert.equal(review.directions_and_research.missions.length,1)
  assert.equal(review.directions_and_research.gaps[0].route_zh,'证据研究')
  assert.deepEqual(review.changes_and_counters.direction_weaken[0].signals,['删除原段落'])
  assert.equal(review.trials_and_decisions.trials[1].evaluations[0].outcome,'反驳')
  assert.equal(review.headline_focus.tone,'stopped')
  assert.doesNotMatch(JSON.stringify(review),/不一致的方向/)
  save('futureOS/F-01-other.md','# F-01 重复文件')
  assert.equal(run(article).directions_and_research.missions.length,0)
})

test('索引重复、私有版本、错误编号和登记错位不能激活质疑或暴露内容', t => {
  const {read,save,run} = fixture(t)
  const index = read('cortexOS/index.json')
  save('cortexOS/index.json',{judgments:[...index.judgments,...index.judgments]})
  assert.equal(run(article).challenge_target,null)
  save('cortexOS/index.json',index)
  const live = read(latest)
  for (const item of [{...live,private:true},{...live,id:'unrelated'},
    {...live,record:{...live.record,headline:'另一份私人记录'}},
    {...live,record:{...live.record,id:'unrelated'}}]) {
    save(latest,item)
    const review = run(article)
    assert.equal(review.summary.judgment_versions.length,0)
    assert.equal(review.summary.originals.length,0)
    assert.equal(review.challenge_target,null)
    assert.doesNotMatch(JSON.stringify(review),/另一份私人记录/)
  }
})

test('沿研究继续只显示明确绑定、未屏蔽的选读', t => {
  const {last,save,run} = fixture(t)
  save('learningOS/personal/weread/研究选读/' + last + '.json',{day:last,stories:[
    {id:'entry',title:'继续阅读',links:[card]},
    {id:'private',title:'隐藏记录',links:[card],private:true},
    {id:'blocked',title:'屏蔽记录',links:[card],blocked:true},
    {id:'near',title:'相近记录',links:['topic-another']},
  ]})
  assert.deepEqual(run(card).selections,[{day:last,id:'entry',title:'继续阅读'}])
})


test('较老的日报引用仍能越过最近版本展示上限，失效的旧版不显示为已核对引用', t => {
  const {brief,read,save,run} = fixture(t)
  const head = read(latest)
  const index = read('cortexOS/index.json')
  index.judgments[0].version = 21
  save('cortexOS/index.json',index)
  for (let version=3; version<=21; ++version) {
    save('cortexOS/judgments/reading-resume/versions/' + String(version).padStart(8,'0') + '.json',
      {...head,version,base_version:version-1})
  }
  const review = run(brief)
  const [j] = review.changes_and_counters.judgments
  assert.equal(j.version,21)
  assert.deepEqual(j.history.filter(v => v.cited).map(v => v.version),[1])
  assert.ok(review.missing.some(s => s.includes('仅显示已核对的部分')))
  save('cortexOS/judgments/reading-resume/versions/00000001.json',{...head,version:1,private:true})
  const updated = run(brief)
  assert.ok(updated.changes_and_counters.judgments.every(r => r.history.every(v => !v.cited)))
})

test('同一编号的双重引用和非文本引文不能为判断绑定原件', t => {
  const {run,save,read} = fixture(t)
  const doc = read(latest)
  doc.record.references.push({...doc.record.references[0],private:true})
  save(latest,doc)
  assert.equal(run(article).summary.originals.length,0)
  assert.equal(run(card).anchored,null)
  doc.record.references.pop()
  doc.record.references[0].quote = ['原文']
  save(latest,doc)
  assert.equal(run(article).summary.originals.length,0)
  assert.equal(run(card).anchored,null)
})
