import {hasTable, iso, sha} from '../library.mjs'
import {sanitizeExternalUrl} from '../matches.mjs'
import {loadMonthly, monthlySource, webAddress} from './monthly.mjs'
import {directory, materials} from './people.mjs'

const bodyPath = /^raw\/(?:bodies\/(?:legacy-agentos\/)?\d{4}-\d\d-\d\d\/[a-f0-9]{16}-[a-f0-9]{16}|legacy\/(?:news|readmes)\/\d{4}\/\d\d\/\d\d\/[^/\\\x00-\x1f]+)\.md$/
function deep(lib, p = {}) {
  const db = lib.database('worldOS/library/library.sqlite')
  if (!hasTable(db,'meta') || db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value !== '3' || !hasTable(db,'readings')) return null
  const fields = 'source_id id,title,summary,family,run_date day,published_date published,material_type category,raw_path path,file_sha256 digest'
  let where = "current=1 AND reading_tier='deep' AND tier='full' AND light=0"
  function read({path,digest,...row}, detail) {
    const bytes = bodyPath.test(path) && lib.bytes(path, 4<<20)
    const raw = bytes && sha(bytes) === digest ? bytes.toString('utf8') : ''
    return {...row, raw: detail ? raw : raw.slice(0, 4000)}
  }
  if (p.id !== undefined) {
    if (typeof p.id !== 'string' || !/^[a-f0-9]{64}$/.test(p.id)) return null
    const row = db.prepare('SELECT '+fields+',url,run,record_id FROM readings WHERE '+where+' AND source_id=?').get(p.id)
    if (!row) return null
    const points = hasTable(db,'statements') ? db.prepare('SELECT statement FROM statements WHERE current=1 AND run=? AND record_id=? AND source_id=? ORDER BY ord')
      .all(row.run,row.record_id,p.id).map(x=>x.statement).filter(Boolean) : []
    return {...read(row,true),url:sanitizeExternalUrl(row.url),points}
  }
  const args = []
  const q = typeof p.q === 'string' && p.q.trim().slice(0,120)
  if (q) {
    where += ' AND (instr(lower(title),lower(?)) OR instr(lower(summary),lower(?)) OR instr(lower(family),lower(?)))'
    args.push(q,q,q)
  }
  if (p.category === 'repo') where += " AND material_type IN ('github','repo')"
  else if (['article','paper','social'].includes(p.category)) { where += ' AND material_type=?'; args.push(p.category) }
  const dates = db.prepare('SELECT run_date day,count(*) n FROM readings WHERE '+where+' GROUP BY run_date ORDER BY run_date').all(...args).filter(r=>iso(r.day))
  const days = Object.fromEntries(dates.map(r=>[r.day,r.n]))
  const day = p.day === 'all' || iso(p.day) ? p.day : dates.at(-1)?.day || 'all'
  const count = day === 'all' ? dates.reduce((n,r)=>n+r.n,0) : days[day] || 0
  if (day !== 'all') {where += ' AND run_date=?'; args.push(day)}
  const pages = Math.max(1,Math.ceil(count/20)), page = Math.min(pages,Math.max(1,parseInt(p.page,10)||1))
  const rows = db.prepare('SELECT '+fields+' FROM readings WHERE '+where+' ORDER BY run_date DESC,published_date DESC,source_id LIMIT 20 OFFSET ?')
    .all(...args,(page-1)*20).map(row=>read(row,false))
  return {rows,days,day,count,page,pages}
}

export function webQueries(lib) {
  return {
    'columnWeb.deep': p=>deep(lib,p),
    'columnWeb.people': ()=>directory(lib),
    'columnWeb.materials': id=>materials(lib,id),
    'columnWeb.monthly': ()=>loadMonthly(lib),
    'columnWeb.monthlySource': async (id,copy)=>{
      const data=await loadMonthly(lib)
      const src=await monthlySource(data,id,copy??undefined,lib)
      if (!src) return null
      const fact=data.facts.get(id),ref=data.refs.get(id)
      const parent=fact?'/monthly?check='+id.slice(0,3)+'#fact-'+id:
        '/monthly?month='+data.months.find(m=>m.evidence.some(f=>f.ref===id)).month+'#ref-'+id
      return {src,fact,ref,parent,address:webAddress(src.row.url)}
    },
  }
}
