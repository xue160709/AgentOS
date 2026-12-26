import { localId } from '../research/local-store'

export const formats = {
  rss:'RSS', url:'网页', web:'网页搜索', arxiv:'arXiv', reddit:'Reddit · 需求',
  'reddit-tech':'Reddit · 技术', subreddit:'Reddit · 社区', twitter:'X · 需求', 'twitter-tech':'X · 技术',
  hackernews:'Hacker News · 需求', 'hackernews-tech':'Hacker News · 技术', section:'Hacker News · 栏目',
  xiaohongshu:'小红书',
}
export type Format = keyof typeof formats
export type Source = {
  id:string; text:string; label:string; format:Format; mode:'once'|'daily'; enabled:boolean
}
type Entry = Source & { event:string; previous:string; at:string; reset:boolean; reason:string }
type State = {version:1; entries:Entry[]}
const control = /[\x00-\x1f\x7f]/
const validId = /^(?:cfg-[a-f0-9]{24}|local-[a-z0-9-]{6,80})$/
const eventId = /^local-[a-z0-9-]{6,80}$/
export function isLinkFormat(format:Format) {
  return format==='rss'||format==='url'
}
export function sourceText(format:Format, value:string) {
  const text = value.trim()
  if (!text || !Object.prototype.hasOwnProperty.call(formats,format) || control.test(text)) throw Error('请选择渠道并填写一行内容。')
  if (isLinkFormat(format)) {
    const invalid = Error('请填写不带登录信息、密钥或内网地址的公开 HTTP 或 HTTPS 网址。')
    if (!/^https?:\/\//i.test(text) || /[\s\\]/.test(text) || text.length>2000) throw invalid
    let url:URL
    try {url = new URL(text)} catch {throw invalid}
    const host = url.hostname.replace(/\.$/,'')
    if (url.username || url.password || !host.includes('.') || /^[\d.]+$/.test(host) ||
        /(?:^|\.)(?:localhost|local|internal|lan|test|invalid|home|onion)$/i.test(host) ||
        [...url.searchParams.keys()].some(key=>/(?:token|secret|password|auth|sign|cookie|bearer|api[_-]?key|session|credential|^key$|^sig$)/i.test(key)) ||
        /(?:token|secret|password|auth|key|session)=/i.test(url.hash)) throw invalid
    return url.toString()
  }
  if (text.startsWith('-') || new TextEncoder().encode(text).length>220) throw Error('关键词限 220 个 UTF-8 字节，开头不能是短横线。')
  if (format==='subreddit' && !/^[\w]{2,32}$/.test(text)) throw Error('请填写社区名，不带 r/。')
  if (format==='section' && !['ask','best','show','top','new','jobs'].includes(text)) throw Error('请选择已有的 Hacker News 栏目。')
  if (format==='arxiv' && !/^cat:[a-zA-Z0-9.-]+(?:[+ ](?:AND|OR)[+ ]cat:[a-zA-Z0-9.-]+)*$/.test(text)) throw Error('请按 cat:cs.AI 或 cat:cs.HC AND cat:cs.AI 填写。')
  return text
}

function validate(row:Entry) {
  if (!row || typeof row !== 'object' || !validId.test(row.id) || !eventId.test(row.event) ||
      !Object.prototype.hasOwnProperty.call(formats,row.format) || typeof row.text!=='string' || !row.text || row.text.length>2000 || control.test(row.text) ||
      typeof row.label!=='string' || row.label.length>100 || control.test(row.label) || typeof row.reason!=='string' ||
      row.reason.length>500 || control.test(row.reason) || typeof row.reset!=='boolean' || typeof row.enabled!=='boolean' ||
      !['once','daily'].includes(row.mode) || typeof row.at!=='string' || !Number.isFinite(Date.parse(row.at))) return false
  return true
}
export const sourceSchema = {
  prefix:'reader.social.sources.v1.',
  parse(raw:unknown):State {
    if (raw==null) return {version:1,entries:[]}
    const data = raw as State
    const invalid = Error('本机来源记录损坏或版本不兼容，已停止写入。')
    if (data.version!==1 || !Array.isArray(data.entries)) throw invalid
    const prior = new Map<string,Entry>()
    const seen = new Set<string>()
    for (const row of data.entries) {
      if (!validate(row) || seen.has(row.event) || row.previous!==(prior.get(row.id)?.event||'') ||
          (prior.has(row.id) && prior.get(row.id)?.format!==row.format)) throw invalid
      seen.add(row.event)
      prior.set(row.id,row)
    }
    return data
  },
}
export function activeSources(data:State) {
  const rows = new Map<string,Entry>()
  for (const row of data.entries) {
    if (row.reset) rows.delete(row.id)
    else rows.set(row.id,row)
  }
  return rows
}
export function lastSourceEvent(data:State, id:string) {
  for (let i=data.entries.length-1;i>=0;i--) if (data.entries[i].id===id) return data.entries[i]
  return undefined
}
export function changeSource(data:State, input:Source, expected:string, reason='', reset=false):State {
  const previous = lastSourceEvent(data,input.id)
  if ((previous?.event||'')!==expected) throw Error('这条记录已在别处修改，请重新打开后核对。')
  if (previous && previous.format!==input.format) throw Error('已有来源不能更换渠道。')
  if (reset && (!previous || previous.reset)) throw Error('此记录已恢复。')
  if (input.format==='section' && !input.id.startsWith('cfg-')) throw Error('只能调整已有的 Hacker News 栏目。')
  const label = input.label.trim()
  if (label.length>100 || control.test(label)) throw Error('名称请使用 100 字以内的单行文本。')
  const text = sourceText(input.format,input.text)
  if (!reset && input.enabled && [...activeSources(data).values()].some(row=>
    row.id!==input.id && row.format===input.format && row.enabled && row.text.toLowerCase()===text.toLowerCase()
  )) throw Error('同一渠道已有这一项，请修改已有记录。')
  const next = { ...input,text,label,event:localId(),previous:expected,at:new Date().toISOString(),reset,reason:reason.trim() }
  if (!validate(next)) throw Error('请检查来源格式和原因，原因最多 500 字。')
  return {version:1,entries:[...data.entries,next]}
}
