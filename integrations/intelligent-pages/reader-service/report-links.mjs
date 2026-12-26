// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import {reportBody} from './format.mjs'
import {visible} from './link-records.mjs'
const visibleIssue=visible.replace('kind','i.kind').replace('payload','i.payload')
const cardVersion=`c.kind=case substr(r.token,2,2) when 'P:' then 'product' when 'T:' then 'tech' else 'case' end and
  ((r.role='prior' and c.kind='product' and c.day<i.day) or (r.role in ('day','snapshot') and c.day=i.day))`
const kinds={case:'需求卡',tech:'技术卡',product:'产品卡'}

export function registeredCards(db,issue) {
  const rows=db.prepare(`
    select r.token original,r.role,c.id,c.kind,c.title,c.day
    from report_card r join item c on c.id=r.card join item i on i.id=r.issue
    where r.issue=? and i.kind='report'
      and ${visibleIssue} and ${cardVersion}
    order by r.pos
  `).all(issue)
  return new Map(rows.map(({original,role,id,kind,title,day},index)=>[original,{
    id,kind,title,original,anchor:'cite-'+id,snapshot:role==='snapshot',prior:role==='prior'?day:undefined,
    label:kinds[kind]+' '+(index+1)+(role==='snapshot'?' · 出报版':'')
  }]))
}

export function cardMentions(db,x,later=false) {
  if(!Object.hasOwn(kinds,x.kind)||!x.day)return []
  return db.prepare(`
    select i.id,i.title,i.day,r.token original,'cite-'||r.card anchor
    from report_card r join item i on i.id=r.issue join item c on c.id=r.card
    where r.card=? and c.kind=? and c.day=? and i.kind='report' and (r.role='prior')=?
      and ${visibleIssue} and ${cardVersion}
    order by i.day desc,i.ord
  `).all(x.id,x.kind,x.day,Number(later))
}

// Join the same dated card to a real hyperlink or its ID in a report, never by date,
// product name or a partial substring of the destination. No network lookups.
export function reportLinks(db,day) {
  if(!/^\d{4}-\d\d-\d\d$/.test(day))return []
  const rows=db.prepare(`
    with picks as (
      select id,kind,title from item where day=? and kind in ('story','new','fresh')
    ), linked as (
      select p.*,e.b as target from picks p join edge e on e.a=p.id
      union all select p.*,e.a from picks p join edge e on e.b=p.id
    )
    select l.id,l.kind,l.title,i.id card,i.kind category,i.title name,i.payload
    from linked l join item i on i.id=l.target
    where i.day=? and i.kind in ('case','opinion','tech','product')
    order by case l.kind when 'story' then 0 when 'new' then 1 else 2 end,i.ord
  `).all(day,day)
  const candidates=[]
  for(const {id,kind,title,card,category,name,payload} of rows){
    candidates.push({pitch:{id,kind,title},card:{id:card,kind:category,title:name}})
    const urls=new Set((JSON.parse(payload).blocks || []).map(b=>b.url).filter(Boolean))
    for(const url of urls){
      if(!/^https?:\/\/[^/\s]+\/[^\s]+$/.test(url))continue
      candidates.push({pitch:{id,kind,title},card:{id:card,kind:category,title:name},url})
    }
  }
  if(!candidates.length)return []
  const issues=db.prepare(`select id,title,grp,json_extract(payload,'$.md') md from item
    where kind='report' and day=? and ${visible} order by ord`).all(day)
  return issues.flatMap(({id,title,grp,md})=>{
    if(typeof md!=='string')return []
    const body=reportBody(md),seen=new Set(),matches=[]
    for(const {pitch,card,url} of candidates.filter(v=>v.url)){
      if(seen.has(pitch.id))continue
      const token=']('+url+')'
      const at=body.indexOf(token)
      if(at<0)continue
      const end=at+token.length
      matches.push({pitch,card,issue:{id,title,grp},end,anchor:'source-'+end})
      seen.add(pitch.id)
    }
    const cited=new Map([...registeredCards(db,id).values()].filter(v=>!v.prior).map(v=>[v.id,v]))
    for(const {pitch,card} of candidates){
      const ref=cited.get(card.id)
      if(seen.has(pitch.id)||ref?.kind!==card.kind)continue
      matches.push({pitch,card,issue:{id,title,grp},anchor:ref.anchor,original:ref.original})
      seen.add(pitch.id)
    }
    return matches
  })
}
