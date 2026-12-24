// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
// The web app and the optional local benchmark must query identical columns,
// filters and ordering. A saved measurement is hidden if the SQL changes.
import {createHash} from 'node:crypto'
export const linkQueries={
  original:`select i.id from source_file f join source s on s.path=f.path join item i on i.id=s.id
    where f.path=? and f.sha256=? and f.proof in ('body','library') and i.kind='report'
    order by i.day desc,i.id limit 1`,
  siblings:`select i.id,i.grp,i.day,i.kind,i.title
    from source_file f join source s on s.path=f.path join item i on i.id=s.id
    where f.path=? and f.sha256=? and i.id<>?
    and i.kind in ('report','tech','opinion','interview','product','need','voice','case','topic','trend','new')
    order by i.day desc,i.ord`
}
const flatten=str=>str.replace(/\s+/g,' ').trim()

export const queryIdentity=sql=>createHash('sha256').update(JSON.stringify(flatten(sql))).digest('hex')

export function validLinkMetrics(r){
  const count=n=>Number.isSafeInteger(n)&&n>=0
  const duration=n=>Number.isFinite(n)&&n>=0
  if(r?.schema!==1||!count(r.groups)||r.groups<1||!count(r.paths)||r.paths<r.groups||
    !count(r.index_bytes)||!r.index_bytes||!count(r.registrations)||!duration(r.median_build_ms)||
    typeof r.created_at!=='string'||!Number.isFinite(Date.parse(r.created_at)))return false
  for(const [key,sql] of Object.entries(linkQueries)){
    const row=r.measurements?.[key]
    if(!row||row.sql_sha256!==queryIdentity(sql))return false
    for(const set of [row.plain,row.indexed]){
      if(!Array.isArray(set?.samples)||set.samples.length!==r.groups||set.paths!==r.paths)return false
      if(set.samples.some(x=>!count(x?.paths)||!x.paths||!count(x.rows)||!count(x.matched)||
        x.matched>x.paths||x.matched>x.rows||!duration(x.ms)||!duration(x.cpu_ms)||
        !/^[a-f0-9]{64}$/.test(x.sha256)))return false
      for(const name of ['paths','matched','rows','ms','cpu_ms']){
        const sum=set.samples.reduce((total,x)=>total+x[name],0)
        if(!duration(set[name])||Math.abs(set[name]-sum)>0.00051)return false
      }
    }
    if(row.plain.samples.some((x,i)=>{
      const y=row.indexed.samples[i]
      return x.sha256!==y.sha256||x.paths!==y.paths||x.rows!==y.rows||x.matched!==y.matched
    }))return false
  }
  return true
}
