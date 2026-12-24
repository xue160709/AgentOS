export const priorityReports=['情报日报','技术日报','需求痛点日报','产品日报']
export const reportSections = [
  ['四份日报',priorityReports],
  ['综合与研究',['今日主线','HCI洞察','UX文章','HCI × AI 交互研究雷达','HCI']],
  ['AI 与商业',['AI 编程使用观察','AI人物观点雷达','AI案例','AI创业情报','商业模式']],
  ['用户与企业',['AI用户痛点','中国用户生活痛点追踪','中国企业工作流问题日报','企业AI痛点','企业工作流问题库']],
  ['周报与月报',['情报周报','趋势与未来','各领域动态','AI编程周报','情报月报']]
]
const frontMatter=/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/
export function reportBody(md) {
  return md.replace(frontMatter,'').replace(/^# [^\n]+\r?\n/,'')
}
export function reportPending(md) {
  return /^(?:日报|报告)?(?:内容)?生成中[。.…]*$/.test(reportBody(md).trim())
}
export const language=x=>x.title.match(/(?:^| · )(CN|EN) \//)?.[1]
export function periodGroups(periods){
  const groups=new Map(['按日','按周','按月','跨日期','其他期次'].map(name=>[name,[]]))
  for(const row of periods){
    const key=/^\d{4}-\d\d-\d\d$/.test(row.day)?'按日':
      /^\d{4}-W\d\d$/.test(row.day)?'按周':
      /^\d{4}-\d\d$/.test(row.day)?'按月':
      row.day.includes(' 至 ')?'跨日期':'其他期次'
    groups.get(key).push(row)
  }
  return [...groups].filter(([,rows])=>rows.length)
}
export function groupsForReports(items) {
  const used=new Set()
  const groupRows=reportSections.map(([name,keys])=>{
    const members=keys.flatMap(k=>items.filter(row=>row.grp===k))
    members.forEach(x=>used.add(x.grp))
    return [name,members]
  })
  return [...groupRows,['其他栏目',items.filter(x=>!used.has(x.grp))]].filter(([,rows])=>rows.length)
}
