// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { hasTable, iso, today } from './library.mjs'
import { checkOnDay } from './calendar.mjs'
import { matchesReport, publication, issueEntries, issueProjection } from './publication.mjs'
import { priorityReports, reportLead, reportPending, reportBody, deskActionLines } from './format.mjs'
import { validLinkMetrics } from './metrics.mjs'
import { entryQueries } from './entry-trace.mjs'
import { entryProofs } from './entry-evidence.mjs'
import { visible, validId } from './link-records.mjs'
import { issueName } from './report-navigation.mjs'

const reportKinds = [...priorityReports, '今日主线']
const sourceKeys = ['brief','tech','needs','product','threads']

export function deliveryQueries(library) {
function libraryDays() {
  const db = library.book()
  const fromSql = hasTable(db,'item') ? db.prepare(
    `SELECT DISTINCT day FROM item WHERE kind='report' AND ${visible} AND grp IN (SELECT value FROM json_each(?)) ORDER BY day DESC`
  ).all(JSON.stringify(reportKinds)).map(r => r.day) : []
  const dates = path => library.entries(path).map(f => f.name.replace(/\.json$/,''))
  const drafts = reportKinds.flatMap(grp => library.entries('daily-reports/' + grp)
    .filter(f => f.isFile() && /^\d{4}-\d\d-\d\d\.md$/.test(f.name)).map(f => f.name.slice(0,10)))
  const days = [...fromSql, ...drafts, ...dates('runs/novelty/daily'), ...dates('learningOS/personal/weread/研究选读'),
    ...dates('runs/delivery'), ...dates('runs/pipeline'), ...dates('runs/schedule').filter(n => n.startsWith('deadline-')).map(n => n.slice(9))]
  return [...new Set(days)].filter(d => iso(d) && d <= today()).sort().reverse()
}
function bulletin(day){
  if(!iso(day))return []
  const db = library.book()
  const indexed=hasTable(db,'item') ? db.prepare(`select id,grp,day,json_extract(payload,'$.md') md,
    json_extract(payload,'$.filename') filename,json_extract(payload,'$.reader_md_sha') reader_md_sha,
    json_extract(payload,'$.source_md_sha') source_md_sha
    from item where kind='report' and day=? and grp in (select value from json_each(?))`).all(day,JSON.stringify(reportKinds)) : []
  const manifest=library.json('runs/delivery/'+day+'/manifest.json')
  if(!db && !manifest && !reportKinds.some(grp => library.inspect('daily-reports/'+grp+'/'+day+'.md')))return []
  const verified=Object.create(null)
  return reportKinds.map((grp,i)=>{
    const key=sourceKeys[i]
    const info=library.json('runs/delivery/'+day+'/sources/'+key+'.json',12*1024*1024)
    const threadDoc=key==='threads'?issueProjection(library,day,info?.published?.inputs?.daily_json_sha,key):null
    const pub=publication(day,key,manifest,info,verified,threadDoc)
    const saved=manifest?.date===day&&manifest?.sources?.[key]
    const filename=grp+'/'+day+'.md'
    // 有多个同名版本时，不能靠 SQLite 的返回顺序选定来源或让主线继承已核状态。
    const candidates=indexed.filter(r=>r.grp===grp&&issueName(r.filename)===filename&&validId(r.id)&&
      typeof r.md==='string'&&r.md.trim()&&!reportPending(r.md))
    const row=candidates.length===1?{...candidates[0],filename}:null
    const same=matchesReport(row,pub,filename)
    if(same)verified[key]=pub
    // Missing/later refreshes can never upgrade an unverified index row.
    const state=candidates.length>1?'ambiguous':same?saved.state:pub&&!row?(pub.state==='confirmed_empty'?'confirmed_empty':'awaiting_index'):row?'archive':'unavailable'
    const local=library.inspect('daily-reports/'+filename) ? filename : ''
    const reason=state==='ambiguous'?'同一文件有多个收录版本。':
      state==='awaiting_index'?'已有交付回执，尚未找到对应收录版。':
      state==='archive' ? (!saved?'缺少本期交付回执。':
        saved.stale_cache||saved.retained_last_good||info?.retained_last_good?'回执保留的是旧版。':
        !pub?'交付回执或所依赖的版本未通过核对。':'收录版与交付时的正文不一致。'):
      state==='unavailable'&&local?'只有本地原稿，交付版本尚未核实。':''
    return {key,grp,id:row?.id,state,day,local,reason,
      summary:same&&typeof saved.summary==='string'?saved.summary:'',lead:same&&state!=='confirmed_empty'?reportLead(row.md,''):'',
      actions:key==='brief'&&row?[...deskActionLines(reportBody(row.md),day).values()]:[],
      time:same?pub.verified_at:'',snapshot:saved?manifest.updated_at:'',
      entries:key==='brief'&&same?issueEntries(day,issueProjection(library,day,pub.inputs.projection_sha),row.md,pub.inputs.report_md_sha):[]}
  })
}
function dailyRun(day){
  if(!iso(day))return {}
  const deadline=library.json('runs/schedule/deadline-'+day+'.json')
  const analysis=library.json('runs/pipeline/'+day+'/analysis.json')
  const stages=analysis?.date===day?analysis.stages||{}:{}
  const start=library.json('runs/pipeline/'+day+'/status.json')
  const flow=['ontology','maintenance','views','signal','judgment','daily','wiki'].map(k=>({
    key:k,at:stages[k]?.at,status:stages[k]?.status
  }))
  const valid = deadline?.date===day && checkOnDay(deadline.checked_at,day) && Array.isArray(deadline.missing) &&
    deadline.missing.every(name=>typeof name==='string' && name.length<=80)
  return {deadline:valid?deadline:null, invalidDeadline:!!deadline&&!valid, flow,start:start?.collection_date===day?start.started_at:''}
}
const experiment=()=>{
  const r=library.json('runs/brief-reuse/replay.json')
  return r?.schema===1 && iso(r.start)&&iso(r.end)&&Array.isArray(r.observations)&&r.totals&&r.history?.timing?r:null
}
const readerExperiment=()=>{
  const v=library.json('runs/brief-reuse/reader.json')
  return v?.schema===1&&v.repeats>0&&v.cold?.ms?.median>0&&v.warm?.ms?.median>=0&&
    v.cold?.cpu?.median>0&&v.warm?.cpu?.median>=0&&v.warm?.hits?.median>=0?v:null
}
const linkExperiment=()=>{
  const metrics=library.json('runs/brief-reuse/links.json')
  return validLinkMetrics(metrics)?metrics:null
}


  return {
    'research.libraryDays': libraryDays, 'research.bulletin': bulletin,
    'research.dailyRun': dailyRun, ...entryQueries(library, bulletin, entryProofs(library)),
    'research.experiment': experiment, 'research.readerExperiment': readerExperiment, 'research.linkExperiment': linkExperiment,
  }
}
