// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
const dayMs=86400000
// 日历旧记录有时仅写本地时刻。带日期的晨检必须属于所选上海日。
export function checkOnDay(stamp, day) {
  if (typeof stamp !== 'string' || stamp.length > 64) return false
  if (/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(stamp)) return true
  if (!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(stamp)) return false
  const ms = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : stamp + '+08:00')
  return Number.isFinite(ms) && new Date(ms + 28800000).toISOString().slice(0,10) === day
}

const reports=['情报日报','需求痛点日报','技术日报','产品日报']
export function calendar(library, now = new Date()) {
 const db = library.runs()
 if (!db) return []
 const local=new Date(now.getTime()+8*3600000).toISOString()
 const today=local.slice(0,10)
 const first=Math.max(Date.parse('2026-10-05'),Date.parse(today)-364*dayMs)
 const rows = db.prepare('SELECT day,updated,data FROM daily WHERE day BETWEEN ? AND ? ORDER BY day')
   .all(new Date(first).toISOString().slice(0,10),today)
 if(!rows.length)return []
 const records=new Map()
 for(const row of rows){
  try {
   const data=JSON.parse(row.data)
   if(data&&typeof data==='object'&&!Array.isArray(data))records.set(row.day,{...data,updated:row.updated})
   else records.set(row.day,{invalid:true})
  } catch { records.set(row.day,{invalid:true}) }
 }
 const days=[]
 for(let t=first;t<=Date.parse(today);t+=dayMs){
  const date=new Date(t).toISOString().slice(0,10)
  const {existing=[],reports:checks={},seen,checked_at,...data}=records.get(date)||{}
  if(data.bodyGroups&&!Object.keys(data.bodyGroups).length){
   data.failures=null
   data.deferred=null
  }
  const hasCheck=!!seen && checkOnDay(checked_at,date)
  const files=reports.map(name=>{
   const c=hasCheck ? checks?.[name] : null
   return {name,exists:Array.isArray(existing)&&existing.includes(name),ok:typeof c?.ok==='boolean'?c.ok:null,at:c?.ok===true?c.at:null}
  })
  const missing=files.filter(f=>!f.exists).map(f=>f.name)
  const late=files.filter(f=>f.ok===false).map(f=>f.name)
  const pending=date===today&&local.slice(11,16)<'09:00'
  // 一份晨检时间戳不能证明四份报告都检查过。
  const checked=hasCheck && files.every(f=>typeof f.ok==='boolean')
  const state=!seen?'无记录':missing.length?(pending?'待出':'缺报'):!checked?'未核时':late.length?'已补齐':'准时'
  days.push({review:[],stages:[],...data,date,state,files,missing,late,checked})
 }
 return days
}
