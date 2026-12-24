// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
export const priorityReports=['情报日报','技术日报','需求痛点日报','产品日报']
const frontMatter=/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/
export function reportBody(md) {
  return md.replace(frontMatter,'').replace(/^# [^\n]+\r?\n/,'')
}
export function reportPending(md) {
  return /^(?:日报|报告)?(?:内容)?生成中[。.…]*$/.test(reportBody(md).trim())
}
export function reportLead(markdown='',fallback='') {
  if(reportPending(markdown)) return '这份存档只保存了生成提示，尚无正文。'
  const description=markdown.match(frontMatter)?.[1]?.match(/^description:\s*(.+)$/m)?.[1]
  if(description) return description.trim().replace(/^["']|["']$/g,'')
  markdown=reportBody(markdown)
  const lead=markdown.match(/<!--\s*lead:start\s*-->([\s\S]*?)(?:<!--\s*lead:end\s*-->|$)/i)?.[1]
  const lines=(lead||markdown).replace(/<!--[\s\S]*?(?:-->|$)/g,'').split(/\n/)
    .filter(s=>!/^(\s*$|#\s|>|!\[|---|[|]|\x60{3})/.test(s.trim()))
    .map(s=>s.trim().replace(/^#+\s+/,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/[*\x60_]/g,'')
      .replace(/^(?:#+\s*|[-•]\s*|\d+[.、]\s+|今日一句话[：:]\s*)/,'').trim())
  const useful=lines.filter(s=>s.length>=12 && !/^(本期窗口|日期|时间范围|生成时间|北京时间|检索|观察窗口|采集|覆盖范围|来源[：:]|本期精选|数据来源|统计|Date\b|Beijing time|https?:|[【〔]\d)/i.test(s))
  const first=useful[0]||lines.find(s=>s.length>=10)||fallback.replace(/<!--.*$/s,'')
  const sentence=first.match(/^.{14,115}?[。！？](?![」”])/u)?.[0]
  return sentence || first.slice(0,250)
}
export const reportSeries=filename=>filename.slice(0,filename.lastIndexOf('/')+1)
export function citedRanges(body,citations) {
  // Validate the exact quote at its recorded line, including multi-line passages.
  const ranges=[]
  let cursor=0
  for(const item of [...citations].sort((a,b)=>a.line-b.line||body.indexOf(a.text)-body.indexOf(b.text))){
    if(!Number.isInteger(item.line)||item.line<1||!item.text)continue
    let start=0
    for(let n=1;n<item.line;n++){
      start=body.indexOf('\n',start)+1
      if(start===0)break
    }
    if(item.line>1&&!start)continue
    const next=body.indexOf('\n',start)
    const at=body.indexOf(item.text,Math.max(start,cursor))
    if(at<0||(next>=0&&at>next))continue
    cursor=at+item.text.length
    ranges.push({start:at,end:cursor,line:item.line})
  }
  return ranges
}
export function selectedLines(body,numbers) {
  const wanted=new Set(numbers)
  const spans=[]
  let start=0
  for(const [i,line] of body.split('\n').entries()) {
    if(wanted.has(i+1)&&line.trim())spans.push({line:i+1,start,end:start+line.length})
    start+=line.length+1
  }
  return spans
}
// Only an unambiguous, dated task-list marker can be an action destination.
// Markdown line numbers are local to each rendering, never persisted as links.
export function deskActionLines(md, day) {
  const found = new Map()
  if (!day || !md) return found
  const unique = new Map()
  let fence = ''
  for (const [i, line] of md.split('\n').entries()) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (delimiter) {
      if (!fence) fence = delimiter
      else if (delimiter.startsWith(fence)) fence = ''
      continue
    }
    if (fence) continue
    const id = /^ {0,3}[-+*]\s+\[[ xX]\]\s+〔(P-\d{4}-\d\d-\d\d-\d+)〕/.exec(line)?.[1]
    if (id?.slice(2, 12) === day) unique.set(id, unique.has(id) ? 0 : i + 1)
  }
  for (const [id, line] of unique) if (line) found.set(line, id)
  return found
}
