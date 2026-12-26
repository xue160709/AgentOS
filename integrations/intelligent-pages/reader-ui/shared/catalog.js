export const labels = {
  inspiration:'创意库', deep:'深读原文库', monthly:'月度分析',
  innovation:'创新侧写', story:'编辑选题', topic:'选题库', fresh:'每日追题', new:'新题草稿', pulse:'痛点变化',
  review:'趋势追踪', weekly:'本周选题', angle:'联读追问', interview:'访谈', old:'旧题再访', novelty:'新发现',
  report:'日报与周刊', digest:'每日联读', thread:'今日主线', need:'痛点专题', voice:'观点与分歧',
  trend:'趋势', future:'未来方向', opportunity:'机会', quote:'金句', note:'读书笔记',
  judgment:'项目判断', case:'需求卡', opinion:'人物观点', product:'产品', tech:'技术',
  check:'查新快照', archive:'历史资料', all:'全站搜索'
}

export const number = n => Number(n||0).toLocaleString('en-US')
export const route = id => /^deep-[a-f0-9]{64}$/.test(id) ? '/deep?id='+id.slice(5) : '/read/'+encodeURIComponent(id)
export const cut = x => typeof x === 'string' ? x.trim().slice(0,100) : ''
export function href(base, values) {
  const params = new URLSearchParams()
  for (const [k,v] of Object.entries(values)) if(v) params.set(k,String(v))
  return base+(params.size?'?'+params:'')
}
export const shortItem = ({id,title,kind,day,grp,lead,linkHash,linkTitle}) => ({
  id,title:kind==='note'&&lead?'《'+title+'》 '+cut(lead):title,kind,day,grp,
  ...(linkHash ? {linkHash, linkTitle:linkTitle||title} : {})
})
export const automatic = x => x.reason?.startsWith('关键词候选')
export const crossLabels = {
  topic:'选题',story:'编辑选题',need:'痛点',opportunity:'机会',trend:'趋势',voice:'观点',
  future:'未来',case:'案例',digest:'联读',review:'追踪',judgment:'判断',interview:'访谈',report:'日报',angle:'追问',quote:'金句'
}
// The bill topic also opens the decision scenario via its pain collection.
const readTogether = [['topic-F3','future-02']]
export function prominent(id,row) {
  if(row.editorial)return true
  return !automatic(row) && ((row.reason==='经痛点专题联读'&&readTogether.some(pair=>pair.includes(id)&&pair.includes(row.id))) ||
    (row.weight>=80 && !['同一原件','领域内的讨论','相关领域','沿用主题，待核范围'].includes(row.reason)))
}
export function threadReports(x) {
  return x.links.filter(v=>v.kind==='report'&&v.day===x.day&&v.reason==='主线引用')
}

export function bridge(items, order) {
  const rows=items
  return order.map(kind => {
    const matches = rows.filter(v=>v.kind===kind)
    if(kind==='opportunity') return matches.find(v=>v.grp==='核读档案') || matches[0]
    if(kind==='need') return matches.find(v=>v.grp!=='比较研究') || matches[0]
    return matches[0]
  }).filter(Boolean)
}
