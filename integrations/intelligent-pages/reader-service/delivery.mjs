// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { hasTable, iso, today } from './library.mjs'
import { matchesReport, publication, issueEntries, issueProjection } from './publication.mjs'
import { priorityReports, reportLead, reportPending, reportBody, deskActionLines } from './format.mjs'
import { validLinkMetrics } from './metrics.mjs'
import { entryQueries } from './entry-trace.mjs'

const reportKinds = [...priorityReports, '今日主线']
const sourceKeys = ['brief','tech','needs','product','threads']

export function deliveryQueries(library) {
function libraryDays() {
  const db = library.book()
  const fromSql = hasTable(db,'item') ? db.prepare(
    "SELECT DISTINCT day FROM item WHERE kind='report' AND grp IN (SELECT value FROM json_each(?)) ORDER BY day DESC LIMIT 120"
  ).all(JSON.stringify(reportKinds)).map(r => r.day) : []
  const dates = path => library.entries(path).map(f => f.name.replace(/\.json$/,''))
  const days = [...fromSql, ...dates('runs/novelty/daily'), ...dates('learningOS/personal/weread/研究选读'),
    ...dates('runs/delivery'), ...dates('runs/schedule').filter(n => n.startsWith('deadline-')).map(n => n.slice(9))]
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
  if(!db && !manifest)return []
  const verified=Object.create(null)
  return reportKinds.map((grp,i)=>{
    const key=sourceKeys[i]
    const info=library.json('runs/delivery/'+day+'/sources/'+key+'.json',12*1024*1024)
    const threadDoc=key==='threads'?issueProjection(library,day,info?.published?.inputs?.daily_json_sha,key):null
    const pub=publication(day,key,manifest,info,verified,threadDoc)
    const saved=manifest?.date===day&&manifest?.sources?.[key]
    const filename=grp+'/'+day+'.md'
    const row=indexed.find(r=>r.grp===grp&&r.filename===filename&&r.md&&!reportPending(r.md))
    const same=matchesReport(row,pub,filename)
    if(same)verified[key]=pub
    // Missing/later refreshes can never upgrade an unverified index row.
    const state=same?saved.state:pub&&!row?(pub.state==='confirmed_empty'?'confirmed_empty':'awaiting_index'):row?'archive':'unavailable'
    return {key,grp,id:row?.id,state,day,summary:same?saved.summary:'',lead:same&&state!=='confirmed_empty'?reportLead(row.md,''):'',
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
  return {deadline:deadline?.date===day?deadline:null,flow,start:start?.collection_date===day?start.started_at:''}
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
    'research.dailyRun': dailyRun, ...entryQueries(library, bulletin),
    'research.experiment': experiment, 'research.readerExperiment': readerExperiment, 'research.linkExperiment': linkExperiment,
  }
}
