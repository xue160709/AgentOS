// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
const dayMs=86400000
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
 const records=new Map(rows.map(row=>[row.day,{...JSON.parse(row.data),updated:row.updated}]))
 const days=[]
 for(let t=first;t<=Date.parse(today);t+=dayMs){
  const date=new Date(t).toISOString().slice(0,10)
  const {existing=[],reports:checks={},seen,checked_at,...data}=records.get(date)||{}
  if(data.bodyGroups&&!Object.keys(data.bodyGroups).length){
   data.failures=null
   data.deferred=null
  }
  const files=reports.map(name=>{
   const c=checks[name]
   return {name,exists:existing.includes(name),ok:c?.ok,at:c?.ok?c.at:null}
  })
  const missing=files.filter(f=>!f.exists).map(f=>f.name)
  const late=files.filter(f=>f.ok===false).map(f=>f.name)
  const pending=date===today&&local.slice(11,16)<'09:00'
  const state=!seen?'无记录':missing.length?(pending?'待出':'缺报'):!checked_at?'未核时':late.length?'已补齐':'准时'
  days.push({review:[],stages:[],...data,date,state,files,missing,late,checked:!!checked_at})
 }
 return days
}
