// Read-only counterpart of IntelligentOS-APP's question review (MIT).
import { hasTable, iso, sha, today } from '../library.mjs'
import { readerHash, validId, visible } from '../link-records.mjs'
import { deliveryQueries } from '../delivery.mjs'
import { list } from '../publication.mjs'
import { clean, plain, readScope, unique } from './article-review-common.mjs'
import { questionReview, registry, sameOriginal, snapshot, sourceReview } from './article-review-history.mjs'
import { directions, roadmap } from './article-review-roadmap.mjs'
import { todayQueries } from './research-today.mjs'

const privateKinds = new Set(['note','quote','opportunity','digest','check','archive','innovation'])
const privateId = /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/
const grouped = new Set(['当天选读','当天需求卡','当日联读','当日同题','当日未归题清单','周选题单'])
const citations = new Set(['正文关联','正文提及判断 · 打开当前版','正文提及方向','专题引用日报','摘录关联卡',
  '提问来源','选读案例','原句所在观点卡，归属待核','登记假设','对应机会','专题联读','同一原件',
  '产品介绍，用户效果待核','查看当前判断，历史复查按原日期保留'])
const directId = row => {
  if (row.kind === 'judgment') return /^judgment-([a-z0-9][a-z0-9_-]{0,119})$/.exec(row.id)?.[1]
  if (row.kind === 'review') {
    const m = /^revision-(\d{4}-\d\d-\d\d)-([a-z0-9][a-z0-9_-]{0,119})$/.exec(row.id)
    if (m && iso(m[1])) return m[2]
  }
  return null
}
const futureId = row => row.kind === 'future' && /^future-\d{2,}$/.test(row.id) ? 'F-' + row.id.slice(7) : ''
const privateReview = {
  is_private_reading:true, is_substantive:false, participation_allowed:false,
  readonly_reason:'本页包含私人阅读资料，只供本机查看，不接入公共问题回查、提问或质疑。',
}

function parse(row) {
  if (!row || !validId(row.id) || privateId.test(row.id) || privateKinds.has(row.kind) ||
      (row.kind === 'angle' && ['机会追问','联读选题'].includes(row.grp))) return null
  let p
  try { p = JSON.parse(row.payload || '{}') } catch { return null }
  if (!plain(p) || (p.id != null && p.id !== row.id) || (p.kind != null && p.kind !== row.kind)) return null
  const code = directId(row) || futureId(row)
  if (code && p.code && p.code !== code) return null
  return p
}

function related(scope, db, item, targets, selected) {
  const groups = { nonEmptyCitations:[], sameDayBrowse:[], editorial:[], keywordCandidates:[] }
  const seen = new Set([item.id])
  const edges = hasTable(db,'edge') ? db.prepare(
    'WITH links AS (SELECT b target,reason,weight FROM edge WHERE a=? UNION ALL SELECT a,reason,weight FROM edge WHERE b=?) ' +
    'SELECT item.id,kind,grp,title,payload,reason,weight FROM links JOIN item ON item.id=target WHERE ' +
    visible + ' ORDER BY weight DESC,item.id LIMIT 257').all(item.id,item.id) : []
  if (item.kind === 'report' && iso(item.day)) {
    const others = db.prepare("SELECT id,kind,grp,title,payload FROM item WHERE day=? AND kind='report' AND " +
      visible + ' ORDER BY grp LIMIT 64').all(item.day)
    for (const r of others) if (!edges.some(e => e.id === r.id)) edges.push({...r,reason:'同期栏目 · 按日期浏览',weight:10})
  }
  for (const row of scope.take(edges,256)) {
    if (!parse(row) || row.id === item.id) continue
    const reason = clean(row.reason,180)
    const group = reason.startsWith('关键词') ? 'keywordCandidates' :
      row.weight === 10 || grouped.has(reason) || reason.includes('按日期浏览') ? 'sameDayBrowse' :
        citations.has(reason) || reason.startsWith('主线引用') ? 'nonEmptyCitations' : 'editorial'
    const key = row.id + '/' + group
    if (seen.has(key)) continue
    seen.add(key)
    groups[group].push({id:row.id,kind:clean(row.kind,60),grp:clean(row.grp,80),title:clean(row.title,260),reason})
    if (group === 'keywordCandidates' || group === 'sameDayBrowse') continue
    if (directId(row)) targets.add(directId(row))
    if (futureId(row)) selected.add(futureId(row))
  }
  return groups
}

function selectionLinks(scope, id) {
  const dir = 'learningOS/personal/weread/研究选读'
  const days = scope.library.entries(dir).filter(x => x.isFile() && x.name.endsWith('.json'))
    .map(x => x.name.slice(0,-5)).filter(d => iso(d) && d <= today()).sort().reverse().slice(0,45)
  const links = []
  for (const day of days) {
    if (links.length >= 2 || scope.library.recordBytes > 32 * 1024 * 1024) break
    const doc = scope.read(dir + '/' + day + '.json')
    if (!doc || !plain({...doc,stories:[]}) || doc.day !== day) continue
    const stories = list(doc.stories).slice(0,24)
    const matches = stories.filter(s => plain(s) && !s.blocked && typeof s.id === 'string' &&
      stories.filter(t => t?.id === s.id).length === 1 &&
      (list(s.links).includes(id) || s.question === id || typeof s.judgment === 'string' && 'judgment-' + s.judgment === id))
    if (!matches.length) continue
    const edition = todayQueries(scope.library)['columnResearch.today.edition'](day)
    for (const item of matches) {
      const verified = edition.stories?.find(s => s.id === item.id)
      if (!verified || verified.verificationState === 'mismatch' || !clean(verified.title)) continue
      if (!list(item.links).includes(id) && item.question !== id && verified.judgment?.status !== 'verified') continue
      links.push({day,id:verified.id,title:clean(verified.title,100)})
    }
  }
  return links.slice(0,2)
}

function synopsis({judgments, missions, gaps, handoffs, questions, changed, decisions, trials, directions}) {
  const unresolved = [], owners = [], dates = []
  for (const j of judgments) {
    if (j.needs_recheck || changed.has(j.id) || j.stale_count) {
      owners.push('判断维护')
      if (j.needs_recheck) unresolved.push([j.headline + ' 待复查',j.recheck_reason].filter(Boolean).join('，'))
      if (changed.has(j.id)) unresolved.push('关联依据变动，需复查 ' + j.headline)
      if (j.stale_count) unresolved.push(j.headline + ' 有 ' + j.stale_count + ' 处引用需要重新核对')
    }
    for (const a of j.alternatives) unresolved.push('尚有另一种可能，' + a.statement)
  }
  for (const m of missions) {
    if (m.status === 'waiting' || m.next_kind === 'wait') {
      unresolved.push(m.waiting_for || m.next_reason || m.question)
      owners.push('研究跟踪（等待触发）')
    } else if (m.status === 'active') owners.push('研究推进中')
  }
  for (const g of gaps) if (['open','routed','in_progress','reopened'].includes(g.status)) {
    unresolved.push('未解决缺口，' + g.statement)
    owners.push(g.route_zh)
  }
  for (const h of handoffs) if (['open','accepted','answered'].includes(h.status)) {
    unresolved.push(h.waiting_condition || h.question)
    owners.push('研究交接')
  }
  for (const q of questions) if (['open','partial'].includes(q.status)) {
    unresolved.push(q.remaining || q.title)
    owners.push('日常监测')
    if (q.expires) dates.push(q.expires + ' 待核实到期')
  }
  for (const d of decisions) if (d.kind === 'future_suggestion' && d.status === 'open') {
    unresolved.push('等你拍板，' + d.id)
    owners.push('等待你的决定')
  }
  const stop = decisions.find(d => d.stopped)
  const wait = missions.find(m => m.status === 'waiting' || m.next_kind === 'wait')
  const hand = handoffs.find(h => ['open','accepted'].includes(h.status) && h.waiting_condition)
  const trial = trials.find(t => t.protocol)
  const maintained = judgments.find(j => j.material_and_verdict_separated)
  const top = judgments[0]
  const focus = stop ? {tone:'stopped',tag:'已停止投入',summary:stop.reason || stop.id} :
    wait || hand ? {tone:'waiting',tag:'正在等待条件',summary:wait?.waiting_for || wait?.next_reason || hand?.waiting_condition || wait?.question} :
    trial ? {tone:'trial',tag:'试验与验证',summary:trial.protocol} :
    maintained ? {tone:'maintained',tag:'判断维持',summary:maintained.headline + '，第 ' + maintained.version + ' 版结论未改动。'} :
    top ? {tone:'neutral',tag:'判断' + (top.reviewed_outcome_zh || top.lifecycle_zh),summary:top.after || top.headline} :
      {tone:'neutral',tag:'研究进度',summary:unresolved[0] || directions[0]?.title || questions[0]?.title || missions[0]?.question}
  return { focus, unresolved:unique(unresolved).slice(0,80), owners:unique(owners), review_dates:unique(dates) }
}

function inspect(library, id, expected) {
  if (!validId(id) || (expected != null && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)))) return null
  if (privateId.test(id)) return privateReview
  const db = library.book()
  if (!hasTable(db,'item')) return null
  const find = db.prepare('SELECT id,kind,grp,title,day,lead,payload FROM item WHERE id=? AND ' + visible + ' LIMIT 2')
  const items = find.all(id)
  if (items.length !== 1) return null
  const item = items[0]
  const data = parse(item)
  if (!data) return privateReview
  const sources = hasTable(db,'source') && hasTable(db,'source_file') ?
    db.prepare('SELECT s.path,f.sha256,f.proof FROM source s JOIN source_file f USING(path) WHERE s.id=? ORDER BY s.path').all(id) : []
  const stamp = readerHash(item,sources)
  if (expected && expected !== stamp) return null
  const missing = new Set()
  const scope = readScope(library,missing)
  const direct = directId(item)
  const targetIds = new Set(direct ? [direct] : [])
  const selected = new Set(futureId(item) ? [futureId(item)] : [])
  const relation_groups = related(scope, db, item, targetIds, selected)
  const reportPins = new Map(), explicit = new Map()
  const { fetch, claims } = registry(scope)
  if (item.kind === 'report' && iso(item.day)) {
    const entries = deliveryQueries(library)['research.dailyEntries'](item.day)
    for (const entry of entries) if (entry.report === id) {
      for (const q of entry.questions) explicit.set(q.id,{ id:q.id,title:clean(q.title),day:q.day,status:clean(q.status,40) })
      for (const pin of entry.claims) if (fetch(pin.id) && fetch(pin.id,pin.version)) {
        const cited = reportPins.get(pin.id) || new Set()
        cited.add(pin.version)
        reportPins.set(pin.id,cited)
        targetIds.add(pin.id)
      }
    }
  }
  const live = new Map()
  for (const key of scope.take([...targetIds],24)) {
    const record = fetch(key)
    if (record) live.set(key,record)
    else missing.add('部分判断的编号或当前版本无法核对')
  }
  const map = directions(scope,selected,[...live.values()].map(x => x.record.links?.future).filter(Boolean),key => {
    const rows = find.all(key)
    return rows.length === 1 && !!parse(rows[0]) && rows[0].kind === 'future'
  })
  if (map.result.size) {
    const eligible = [...claims.values()].filter(row => row && row.type === 'future_assumption')
    for (const row of scope.take(eligible,160)) {
      if (live.size >= 24) { missing.add('仅显示前 24 条关联判断'); break }
      const doc = fetch(row.id)
      if (doc?.record.type === 'future_assumption' && map.result.has(map.paths.get(doc.record.links?.future))) live.set(row.id,doc)
    }
  }
  const originals = sourceReview(scope,id,live)
  let anchored = null
  if (!['judgment','review','report','future','thread'].includes(item.kind) && [...originals.rows.values()].some(x => x.binding === 'reader' && x.record.readable)) {
    for (const row of scope.take([...claims.values()].filter(Boolean),160)) {
      const doc = fetch(row.id)
      if (!doc || !sameOriginal(doc.record,originals.rows)) continue
      anchored = {id:row.id,version:row.version,title:clean(doc.record.headline || doc.record.statement,52)}
      break
    }
  }
  const judgments = [...live.values()].map(doc => snapshot(scope,doc,fetch,originals.rows,reportPins.get(doc.id) || new Set()))
  const pending = questionReview(scope,live,fetch,explicit)
  const { missions,gaps,trials,decisions } = roadmap(scope,map)
  const dirs = [...map.result.values()]
  const { focus,...summary } = synopsis({ judgments, ...pending, directions:dirs, missions,gaps,trials,decisions })
  const challenge = judgments.find(j => j.id === direct)
  const judgment_versions = judgments.map(({id,version,headline,material_and_verdict_separated,reviewed_outcome_zh,lifecycle_zh}) =>
    ({id,version,headline,material_and_verdict_separated,reviewed_outcome_zh,lifecycle_zh}))
  const version = challenge?.version || (futureId(item) && map.result.has(futureId(item))
    ? futureId(item) + '@' + sha(JSON.stringify([stamp,dirs,judgment_versions])).slice(0,12) : 'item@' + stamp.slice(0,12))
  return {
    reader_id:id, kind:item.kind, day:iso(item.day) ? item.day : '', is_private_reading:false,
    is_substantive:!!(judgments.length || dirs.length || pending.questions.length || pending.handoffs.length),
    participation_allowed:true, target_version:version, challenge_target:challenge ? {judgment_id:challenge.id, version:challenge.version} : null,
    direct:challenge?.id || '', anchored, selections:selectionLinks(scope,id), headline_focus:focus,
    summary:{...summary, originals:originals.originals, judgment_versions,
      material_dates:unique(originals.originals.filter(o => o.readable).map(o => o.date)).sort().reverse()},
    changes_and_counters:{judgments,direction_weaken:dirs.filter(d => d.weaken.length).map(d => ({future:d.id,signals:d.weaken}))},
    directions_and_research:{directions:dirs,missions,gaps,handoffs:pending.handoffs,questions:pending.questions},
    trials_and_decisions:{trials,decisions}, relation_groups, missing:[...missing], delivery_notice:item.kind === 'report',
  }
}

export function articleReviewQueries(library) {
  return { 'columnReview.inspect': (id, expected) => inspect(library,id,expected) }
}

