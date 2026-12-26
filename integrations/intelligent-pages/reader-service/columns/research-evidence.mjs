// Adapted from IntelligentOS-APP (MIT), agentos/data/{research/records,novelty/data}.js.
// Every read uses the host-granted Library, with no direct filesystem, network,
// source scripts, or renderer-provided paths. Keep the record's original digest,
// body-region checks, independent-source checks and per-line quote verification.
import { posix } from 'node:path'
import { iso, sha as hash, today as dateKey } from '../library.mjs'
import { existsVersion, list, qid, slug, words } from '../publication.mjs'
import { isPrivateRecord } from '../entry-trace.mjs'
const fileBytes = (library, name, limit) => {
  if (!family.test(name) || isPrivatePathLike(name) || name.split('/').some(part => PRIVATE_SEGMENTS.has(part.toLowerCase()))) return null
  return library.bytes(name, limit)
}
const recordJSON = (library, name, limit) => library.json(name, limit)
const MAX_QUOTE_CHARS = 800

const SENSITIVE_KEY_RE = /(?:^|[_-])(?:token|secret|pass(?:word|wd)?|pwd|auth|api_?key|access_?key|private_?key|session(?:id)?|sid|sig(?:nature)?|jwt|bearer|cookie|credential|email|phone|key)(?:$|[_-])/i;
const SENSITIVE_HASH_RE = /(?:^|[#&?])(?:access_token|id_token|token|auth|secret|api_key|password)=/i;


function isPrivateOrLocalHost(host) {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h || h.includes(':') || h.startsWith('[')) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa') || h.endsWith('.lan')) return true;
  if (!h.includes('.')) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function sanitizeExternalUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || trimmed.includes("\\") || /[\u0000-\u0020\u007f]/.test(trimmed)) return null;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (isPrivateOrLocalHost(u.hostname)) return null;
  for (const [k] of u.searchParams) {
    if (SENSITIVE_KEY_RE.test(k)) return null;
  }
  if (u.hash && SENSITIVE_HASH_RE.test(u.hash)) return null;
  for (const key of new URLSearchParams(u.hash.slice(1)).keys()) {
    if (SENSITIVE_KEY_RE.test(key)) return null;
  }
  return hasSensitiveUrl(u) ? null : u.href;
}


const SENSITIVE_PARAM_RE = /(?:token|secret|signature|ticket|session|cookie|jwt|bearer|passwd|password|credential|xsec|csrf|xsrf|apikey|api[_-]?key|access[_-]?key|private[_-]?key|auth(?:orization)?(?![a-z])|auth[_-]|(?<![a-z])(?:key|sig|sign|sid|pwd|pass|uin|chksm)(?![a-z]))/i
const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/
const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/
const CRED_RE = /(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:sk|pk)[-_](?:live|test|ant|proj)?[-_A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|A(?:K|S)IA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}|\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|id[_-]?token|secret[_-]?key|client[_-]?secret|password|passwd|pwd|private[_-]?key|xsec[_-]?token|cookie|authorization)\s*[:=]\s*['"]?[^\s'"`,;]{4,}|\btoken\s*[:=]\s*['"]?[^\s'"`,;]{6,}|[a-z][a-z0-9+.-]*:\/\/[^/\s@]+:[^/\s@]+@)/i
const tryUrl = s => { try { return new URL(s) } catch { return null } }
const skipBlank = (lines, i) => {
  while (i < lines.length && !lines[i].trim()) i++
  return i
}
const unwrapUrl = raw => {
  const m = raw.trim().match(/^\[[^\]]*\]\(([^)]+)\)$/)
  const s = (m ? m[1] : raw).trim()
  return /^<.*>$|^".*"$|^'.*'$/.test(s) ? s.slice(1, -1).trim() : s
}
const hasSensitiveUrl = u => (
  Boolean(u.username || u.password) || EMAIL_RE.test(u.href) || CRED_RE.test(u.href)
  || [...u.searchParams].some(([k, v]) => SENSITIVE_PARAM_RE.test(k) || EMAIL_RE.test(v) || CRED_RE.test(v))
  || u.hash.slice(1).split(/[&;]/).some(p => SENSITIVE_PARAM_RE.test(p.split('=')[0]))
)

function publicHeaderLink(str) {
  const u = tryUrl(str)
  if (!u || u.username || u.password || str.includes('\\') || CTRL_RE.test(str)) return null
  if (u.origin === 'https://www.xiaohongshu.com' && /^\/search_result\/[0-9a-fA-F]{24}$/.test(u.pathname)) {
    u.search = u.hash = ''
  }
  return sanitizeExternalUrl(u.href)
}


function parseDocument(rawText) {
  const lines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const rawUrls = []
  const yamlEnd = lines[0]?.trim() === '---' ? lines.slice(1, 50).findIndex(l => l.trim() === '---') + 1 : 0
  if (yamlEnd > 1 && lines.slice(1, yamlEnd).every(l => !l.trim() || /^\s|^#|^[A-Za-z0-9_-]+\s*:/.test(l))) {
    for (const l of lines.slice(1, yamlEnd)) {
      const m = l.match(/^\s*(?:url|source_url)\s*:\s*(.+)$/i)
      if (m) rawUrls.push(unwrapUrl(m[1]))
    }
    return { lines, bodyStart: skipBlank(lines, yamlEnd + 1), rawUrls }
  }
  const first = skipBlank(lines, 0)
  const i = /^#(?:\s|$)/.test(lines[first] ?? '') ? skipBlank(lines, first + 1) : first
  const meta = lines[i] ?? ''
  if (/^\*\*(?:来源|链接|日期|信号强度)\*\*\s*[:：]/.test(meta.trim()) && /\*\*(?:来源|链接)\*\*\s*[:：]/.test(meta)) {
    const sep = skipBlank(lines, i + 1)
    if (lines[sep]?.trim() === '---') {
      for (const seg of meta.split('|')) {
        const m = seg.trim().match(/^\*\*链接\*\*\s*[:：]\s*(.+)$/)
        if (m) rawUrls.push(unwrapUrl(m[1]))
      }
      return { lines, bodyStart: skipBlank(lines, sep + 1), rawUrls }
    }
  }
  return { lines, bodyStart: 0, rawUrls }
}

export function extractHeaderUrls(rawText) {
  if (typeof rawText !== 'string') return { foundAny: false, safeUrls: [] }
  let foundAny = false
  const safe = new Set()
  for (const item of parseDocument(rawText).rawUrls) {
    if (!item || !/^(?:[a-z][a-z0-9+.-]*:|\/\/|www\.)/i.test(item)) continue
    foundAny = true
    const clean = publicHeaderLink(item)
    if (clean) safe.add(clean)
  }
  return { foundAny, safeUrls: safe.size > 1 ? [] : [...safe] }
}

export function verifyQuoteAtLine(rawText, quote, lineStart) {
  if (typeof rawText !== 'string' || typeof quote !== 'string' || !Number.isInteger(lineStart) || lineStart < 1) return { ok: false, reason: '输入参数或行号无效' }
  const q = quote.replace(/\r\n?/g, '\n')
  if (!q.trim()) return { ok: false, reason: '引文不能为空' }
  const { lines, bodyStart } = parseDocument(rawText)
  const startIdx = lineStart - 1
  if (startIdx < bodyStart) return { ok: false, reason: '引文不能位于文档头部或分隔行' }
  const endIdx = startIdx + q.split('\n').length - 1
  if (endIdx >= lines.length) return { ok: false, reason: '引文行号超出正文范围' }
  if (!lines.slice(startIdx, endIdx + 1).join('\n').includes(q)) return { ok: false, reason: '指定行号处未逐字匹配引文' }
  if (CTRL_RE.test(q) || EMAIL_RE.test(q) || CRED_RE.test(q)) return { ok: false, restricted: true, reason: '引文包含受限或敏感内容' }
  for (const m of q.matchAll(/https?:\/\/[^\s<>'"\])）]+/gi)) {
    const u = tryUrl(m[0].replace(/[.,;:!?。，；：！？]+$/, ''))
    if (!u || hasSensitiveUrl(u)) return { ok: false, restricted: true, reason: '引文包含受限链接' }
  }
  const chars = [...q]
  const excerpt = chars.length > MAX_QUOTE_CHARS ? `${chars.slice(0, MAX_QUOTE_CHARS).join('')}…` : q
  return { ok: true, lineStart, lineEnd: endIdx + 1, excerpt }
}



export const boardItemId = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/

const family=/^(raw\/(?:bodies|legacy\/news|producthunt)|wiki\/sources|researchOS\/sources)\/.+\.md$/
const PROXY_URL_RE=/^https?:\/\/r\.jina\.ai\/(https?:\/\/.+)$/i
const ARXIV_ID_RE=/arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})/gi
const URL_IN_BODY_RE=/https?:\/\/[^\s<>)\]\'"，。；、]+/gi
const REPOST_CUE_RE=/(?:转载自|转自[:：\s]|转发自|译自[:：\s]|编译自|原载于|原文链接|原研究|一项新研究|研究团队发表|论文指出|论文显示|originally\s+published|reposted\s+from|reprinted\s+from|syndicated\s+from|according\s+to\s+a\s+(?:new\s+)?(?:study|paper|report)|researchers\s+(?:at|from)\b)/i
const REPOST_TITLE_RE=/^\s*(?:\[(?:repost|转载|转|译)\]|(?:转载|转发|转自|编译)[:：\s]+)|\b(repost|reprint|syndicated)\b/i
const CAPTURE_META_LINE_RE=/^(?:\*\*(?:来源|链接|日期|发布日期|发布时间|抓取时间|信号强度|作者|分类|频道|出处|Source|URL|Link|Date|Published|Fetched|Author|Strength)\*\*\s*[:：]|(?:来源|链接|日期|发布日期|发布时间|抓取时间|信号强度|作者|Source|URL|Link|Date|Published|Fetched|Author)\s*[:：]|[-*]\s*(?:来源|链接|日期|发布时间|抓取时间|作者|Source|URL|Date)\s*[:：])/i
const CAPTURE_KEY_RE=/(?:\*\*(?:来源|链接|日期|信号强度|抓取时间|Source|URL|Date)\*\*\s*[:：]|^(?:来源|链接|日期|Source|URL|Date)\s*[:：]|^[-*]\s*(?:来源|链接|日期|Source|URL|Date)\s*[:：])/i
const CAPTURE_URL_RE=/^(?:[-*]\s*)?(?:\*\*)?(?:链接|原文链接|URL|Link)(?:\*\*)?\s*[:：]\s*(https?:\/\/\S+)/im
const CAPTURE_SOURCE_RE=/^(?:[-*]\s*)?(?:\*\*)?(?:来源|出处|Source)(?:\*\*)?\s*[:：]\s*([^\n]+)/im
const PRIVATE_SEGMENTS=new Set(['personal','private','weread','见机'])
const HTML_OVERLAY_BLOCK_RE=/<!--\s*[A-Za-z0-9_.-]+:start\b[\s\S]*?-->[\s\S]*?<!--\s*[A-Za-z0-9_.-]+:end\b[\s\S]*?-->/gi
const HTML_COMMENT_RE=/<!--[\s\S]*?-->/g
const FETCH_HEADER_LINE_RE=/^\s*(?:[-*>]\s*)?(?:\*\*|__)?(?:title|url|url\s+source|source|source\s+url|published(?:\s+time|\s+at|\s+date)?|collected(?:\s+at|\s+date)?|fetched(?:\s+at)?|captured(?:\s+at)?|ingested(?:\s+at)?|archived(?:\s+at)?|source_date|date|author|site|domain|host|language|status|content-type|markdown\s+content|file|path|sha256|warning|来源|来源链接|原文|原文链接|链接|网址|发布|发布时间|发布日期|采集|采集时间|采集日期|抓取|抓取时间|入库|入库时间|入库日期|来源日期|日期|作者|站点|域名|标题)(?:\*\*|__)?\s*[:：]\s*.*$/i
const EXCLUDED_SECTION_NAMES=new Set([
  '摘要','概要','概览','内容摘要','核心摘要','一句话摘要','ai摘要','ai 摘要',
  '自动摘要','总结','核心总结','summary','abstract','tl;dr','tldr','overview',
  'executive summary',
  '元数据','抓取头','抓取信息','来源信息','基础信息','文件信息',
  'metadata','fetch header','source info','source metadata','provenance',
  '覆盖层','覆盖','人工覆盖','系统覆盖','批注','系统备注','衍生信息','反向链接',
  'overlay','overlays','annotations','backlinks','generated'
])
const WIKI_SOURCE_EXCLUDED_SECTIONS=new Set(['关系','技术项','实体','未知与争议'])
const WIKI_SOURCE_QUOTE_ONLY_SECTIONS=new Set(['陈述','需求'])
const WIKI_RAW_FOOTNOTE_RE=/^\s*\[\^raw\]\s*:/i
const WIKI_BLOCKQUOTE_LINE_RE=/^\s*>\s+\S/


function isBinaryBuffer(buf){
  if(!buf||!buf.length)return true
  if(buf.includes(0))return true
  return buf.length>=15&&buf.subarray(0,15).toString('latin1')==='SQLite format 3'
}
function splitFrontmatter(content){
  const bom=content.startsWith('\ufeff')?1:0
  const rest=content.slice(bom)
  const mOpen=/^---[ \t]*\r?\n/.exec(rest)
  if(!mOpen)return {fm:null,bodyStart:bom}
  const pos=bom+mOpen[0].length
  const closeRe=/^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm
  closeRe.lastIndex=pos
  const mClose=closeRe.exec(content)
  if(!mClose)return {fm:null,bodyStart:bom}
  return {fm:content.slice(pos,mClose.index),bodyStart:mClose.index+mClose[0].length}
}
function unquoteYamlScalar(val){
  const s=(val||'').trim()
  if(!s||['null','~','none'].includes(s.toLowerCase()))return ''
  if(s.length>=2&&s[0]==='"'&&s.at(-1)==='"'){
    try{const dec=JSON.parse(s);if(typeof dec==='string')return dec.trim()}catch{}
    return s.slice(1,-1).trim()
  }
  if(s.length>=2&&s[0]==="'"&&s.at(-1)==="'")return s.slice(1,-1).replaceAll("''","'").trim()
  return s
}
function parseSourceFrontmatter(rawText){
  const norm=rawText.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n')
  const {fm}=splitFrontmatter(norm)
  if(fm===null)return {}
  const out={}
  const topKeys=new Set(['url','raw_path','content_hash','file_sha256','published_at','published_date','published','collected','source_date','source_family','source','domain','title'])
  const xKeys=new Set(['url','published','collected','source_date','record_id','tier','coverage'])
  let section=null,curSrc=null
  const srcItems=[]
  for(const rawLn of fm.split('\n')){
    if(!rawLn.trim()||rawLn.trimStart().startsWith('#'))continue
    const indent=rawLn.length-rawLn.trimStart().length
    if(indent===0){
      if(curSrc!==null){srcItems.push(curSrc);curSrc=null}
      const m=/^([A-Za-z0-9_-]+):(.*)$/.exec(rawLn)
      if(!m){section=null;continue}
      const k=m[1],rest=m[2].trim()
      if((k==='sources'||k==='x_agentos')&&!rest){section=k}
      else{
        section=null
        if(topKeys.has(k)&&rest){const v=unquoteYamlScalar(rest);if(v)out[k]=v}
      }
      continue
    }
    if(section==='x_agentos'&&indent>=2){
      const m=/^  ([A-Za-z0-9_-]+):\s*(.*)$/.exec(rawLn)
      if(m){
        const k=m[1],v=unquoteYamlScalar(m[2])
        if(xKeys.has(k)&&v){
          out['x_agentos.'+k]=v
          if(!out[k])out[k]=v
          if(k==='published'&&!out.published_at)out.published_at=v
          else if(k==='source_date'&&!out.published_date)out.published_date=v
        }
      }
    }else if(section==='sources'){
      const mItem=/^\s*-\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(rawLn)
      if(mItem){
        if(curSrc!==null)srcItems.push(curSrc)
        curSrc={[mItem[1]]:unquoteYamlScalar(mItem[2])}
        continue
      }
      const mKv=/^\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(rawLn)
      if(mKv&&curSrc!==null)curSrc[mKv[1]]=unquoteYamlScalar(mKv[2])
    }
  }
  if(curSrc!==null)srcItems.push(curSrc)
  for(const item of srcItems){
    if(typeof item.id==='string'&&item.id.trim().toLowerCase()==='raw'&&typeof item.resource==='string'&&item.resource.trim()){
      out.raw_resource=item.resource.trim()
      break
    }
  }
  return out
}
function sanitizeDirectOriginalPath(rawPath){
  if(typeof rawPath!=='string')return ''
  const raw=rawPath.trim()
  if(!raw||/[\x00-\x1f\\]/.test(raw)||raw.startsWith('/')||raw.startsWith('~')||/^[A-Za-z]:/.test(raw))return ''
  const parts=raw.split('/').filter(Boolean)
  if(!parts.length||parts.some(p=>p==='.'||p==='..'||p.toLowerCase()==='.env'||p.toLowerCase().startsWith('.env.')||PRIVATE_SEGMENTS.has(p.toLowerCase())))return ''
  const norm=parts.join('/')
  return family.test(norm)?norm:''
}
function resolveSafeRelativeOriginal(sourceRelPath,relResource){
  if(typeof sourceRelPath!=='string'||typeof relResource!=='string')return ''
  const raw=relResource.trim()
  if(!raw||/[\x00-\x1f\\]/.test(raw)||raw.startsWith('/')||raw.startsWith('~')||/^[A-Za-z]:/.test(raw))return ''
  const baseDir=posix.dirname(sourceRelPath.trim())
  const joined=baseDir&&baseDir!=='.'?posix.join(baseDir,raw):raw
  const norm=posix.normalize(joined)
  if(!norm||norm==='.'||norm==='..'||norm.startsWith('/')||norm.startsWith('../'))return ''
  const parts=norm.split('/')
  if(parts.some(p=>!p||p==='.'||p==='..'||p.toLowerCase()==='.env'||p.toLowerCase().startsWith('.env.')||PRIVATE_SEGMENTS.has(p.toLowerCase())))return ''
  return family.test(norm)?norm:''
}
function normalizeHeadingName(rawHeading){
  return String(rawHeading||'')
    .replace(/[`*_~]+/g,'').trim()
    .replace(/^(?:§\s*\d+(?:\.\d+)*|\d+(?:\.\d+)*[.)、]|[一二三四五六七八九十]+[、.．])\s*/,'')
    .replace(/\s*[（(][^）)]*[）)]\s*$/,'')
    .replace(/\s+/g,' ').trim().toLowerCase()
}
function mergeIntervals(intervals){
  const ordered=intervals.filter(([s,e])=>e>s).map(([s,e])=>[Math.max(0,s),e]).sort((a,b)=>a[0]-b[0]||a[1]-b[1])
  if(!ordered.length)return []
  const merged=[ordered[0]]
  for(let i=1;i<ordered.length;i++){
    const [s,e]=ordered[i]
    const last=merged[merged.length-1]
    if(s<=last[1])last[1]=Math.max(last[1],e)
    else merged.push([s,e])
  }
  return merged
}
function computeBodyRegions(content,isWikiSource=false){
  const {bodyStart}=splitFrontmatter(content)
  const n=content.length
  if(bodyStart>=n)return []
  const excluded=[]
  const lines=[]
  let cur=bodyStart
  while(cur<n){
    const nl=content.indexOf('\n',cur)
    const le=nl===-1?n:nl+1
    let txt=content.slice(cur,le)
    if(txt.endsWith('\r\n'))txt=txt.slice(0,-2)
    else if(txt.endsWith('\n')||txt.endsWith('\r'))txt=txt.slice(0,-1)
    lines.push({ls:cur,le,txt})
    cur=le
  }
  let headerEnd=bodyStart
  for(let idx=0;idx<Math.min(lines.length,35);idx++){
    const {ls,le,txt}=lines[idx]
    if(ls-bodyStart>3500)break
    if(/^\s*markdown\s+content\s*[:：]\s*$/i.test(txt)){
      const pref=lines.slice(0,idx).map(x=>x.txt).filter(t=>t.trim())
      if(!pref.length||pref.every(t=>FETCH_HEADER_LINE_RE.test(t))){
        headerEnd=le
        break
      }
    }
  }
  if(headerEnd===bodyStart){
    let i=0
    while(i<lines.length&&!lines[i].txt.trim())i++
    let metaStart=i
    if(i<lines.length&&/^#(?:\s+.*|\s*)$/.test(lines[i].txt)){
      let j=i+1
      while(j<lines.length&&!lines[j].txt.trim())j++
      if(j<lines.length&&FETCH_HEADER_LINE_RE.test(lines[j].txt))metaStart=j
    }
    let k=metaStart,matchedMeta=0
    while(k<lines.length){
      const txt=lines[k].txt
      if(!txt.trim()){
        if(matchedMeta>0)break
        k++;continue
      }
      if(FETCH_HEADER_LINE_RE.test(txt)){matchedMeta++;k++;continue}
      break
    }
    if(matchedMeta>0){
      let endIdx=k
      while(endIdx<lines.length&&!lines[endIdx].txt.trim())endIdx++
      if(endIdx<lines.length&&/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[endIdx].txt))endIdx++
      headerEnd=endIdx>0?lines[endIdx-1].le:bodyStart
    }
  }
  if(headerEnd>bodyStart)excluded.push([bodyStart,headerEnd])
  for(const re of [HTML_OVERLAY_BLOCK_RE,HTML_COMMENT_RE]){
    re.lastIndex=bodyStart
    let m
    while((m=re.exec(content))!==null)excluded.push([m.index,m.index+m[0].length])
  }
  const headingRe=/^(#{1,6})\s+(.+?)\s*#*\s*$/
  let exclLevel=null,exclStart=null,quoteOnlyLevel=null
  for(const {ls,le,txt} of lines){
    if(le<=headerEnd)continue
    if(WIKI_RAW_FOOTNOTE_RE.test(txt)){excluded.push([ls,le]);continue}
    const hm=headingRe.exec(txt)
    if(hm){
      const lvl=hm[1].length
      const name=normalizeHeadingName(hm[2])
      if(exclLevel!==null&&lvl<=exclLevel){
        excluded.push([exclStart,ls])
        exclLevel=null;exclStart=null
      }
      if(quoteOnlyLevel!==null&&lvl<=quoteOnlyLevel)quoteOnlyLevel=null
      if(exclLevel===null&&(EXCLUDED_SECTION_NAMES.has(name)||(isWikiSource&&WIKI_SOURCE_EXCLUDED_SECTIONS.has(name)))){
        exclLevel=lvl;exclStart=ls
        continue
      }
      if(exclLevel===null&&isWikiSource&&WIKI_SOURCE_QUOTE_ONLY_SECTIONS.has(name)){
        quoteOnlyLevel=lvl
        excluded.push([ls,le])
        continue
      }
      if(quoteOnlyLevel!==null)excluded.push([ls,le])
      continue
    }
    if(exclLevel===null&&quoteOnlyLevel!==null&&!WIKI_BLOCKQUOTE_LINE_RE.test(txt)){
      excluded.push([ls,le])
    }
  }
  if(exclLevel!==null&&exclStart!==null)excluded.push([exclStart,n])
  const mergedExcl=mergeIntervals(excluded)
  const regions=[]
  let cursor=bodyStart
  for(const [es,ee] of mergedExcl){
    if(es>cursor)regions.push([cursor,es])
    cursor=Math.max(cursor,ee)
  }
  if(cursor<n)regions.push([cursor,n])
  return regions
}
function inBodyRegions(regions,s,e){
  return e>s&&regions.some(([rs,re])=>rs<=s&&e<=re)
}

function canonicalUrl(raw){
  const s=typeof raw==='string'?raw.trim().replace(/[.,;:!?]+$/,''):''
  if(!s||/\s/.test(s))return ''
  const unwrapped=PROXY_URL_RE.exec(s)?.[1]||s
  try{
    const u=new URL(unwrapped)
    if(!['http:','https:'].includes(u.protocol)||!u.hostname)return ''
    let host=u.hostname.toLowerCase()
    for(const pref of ['www.','m.','mobile.'])if(host.startsWith(pref)){host=host.slice(pref.length);break}
    const port=u.port&&!((u.protocol==='http:'&&u.port==='80')||(u.protocol==='https:'&&u.port==='443'))?':'+u.port:''
    return `${u.protocol}//${host}${port}${u.pathname.replace(/\/+$/,'')}`
  }catch{return ''}
}
function extractSourceMeta(relPath,rawText,root=null,memo=null){
  const norm=rawText.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n')
  const fm=parseSourceFrontmatter(norm)
  const {bodyStart}=splitFrontmatter(norm)
  const afterFm=norm.slice(bodyStart).replace(/^\n+/,'')
  const headLines=afterFm.split('\n').slice(0,25)
  const headBlock=headLines.join('\n')
  const capUrl=CAPTURE_URL_RE.exec(headBlock)?.[1]||''
  const capSrc=CAPTURE_SOURCE_RE.exec(headBlock)?.[1]||''
  let diskUrl=canonicalUrl(fm.url||capUrl)
  let body=afterFm
  const lines=afterFm.split('\n')
  let idx=0
  while(idx<lines.length&&!lines[idx].trim())idx++
  if(idx<lines.length&&/^#\s+\S/.test(lines[idx].trim())){
    const metaLines=[]
    let hrIdx=-1,ok=true
    for(let j=idx+1;j<Math.min(lines.length,idx+20);j++){
      const ln=lines[j].trim()
      if(!ln)continue
      if(/^(?:-{3,}|\*{3,})$/.test(ln)){hrIdx=j;break}
      if(CAPTURE_META_LINE_RE.test(ln))metaLines.push(ln)
      else{ok=false;break}
    }
    if(ok&&hrIdx!==-1&&metaLines.length&&metaLines.some(m=>CAPTURE_KEY_RE.test(m))){
      const rest=lines.slice(hrIdx+1).join('\n').replace(/^\n+/,'')
      if(rest.trim())body=rest
    }
  }
  const bodyClean=body.trim()
  const bodySha=bodyClean.replace(/\s+/g,'').length>=32?hash(Buffer.from(bodyClean,'utf8')):''
  let fam=(fm.source_family||fm.domain||'').trim().toLowerCase()
  if(!fam&&diskUrl){try{fam=new URL(diskUrl).hostname.toLowerCase()}catch{}}
  if(!fam&&(fm.source||capSrc))fam=(fm.source||capSrc).trim().toLowerCase().replace(/\s+/g,' ').replace(/^[\[\]()（）]+|[\[\]()（）]+$/g,'')
  if(['','unknown','none','null','未知'].includes(fam))fam=''
  let origRaw=sanitizeDirectOriginalPath(fm.raw_path)
  if(!origRaw&&fm.raw_resource)origRaw=resolveSafeRelativeOriginal(relPath,fm.raw_resource)
  if(!origRaw&&relPath.startsWith('raw/'))origRaw=relPath
  let origSha=(fm.content_hash||fm.file_sha256||'').trim().toLowerCase()
  if(!/^[a-f0-9]{64}$/.test(origSha))origSha=''
  let arxivIds=[...new Set([...norm.matchAll(ARXIV_ID_RE),...diskUrl.matchAll(ARXIV_ID_RE)].map(m=>m[1]))]
  let refUrls=[...new Set([...bodyClean.slice(0,8000).matchAll(URL_IN_BODY_RE)].map(m=>canonicalUrl(m[0])).filter(Boolean))]
  const firstH1=headLines.slice(0,8).find(l=>/^#\s+\S/.test(l.trim()))?.replace(/^#+\s*/,'').trim()||''
  let repostCue=REPOST_CUE_RE.test(afterFm.slice(0,2000))||(!!firstH1&&REPOST_TITLE_RE.test(firstH1))
  let rawBodySha=''
  // Safely reuse whitelisted raw original metadata for same-source folding (never replaces quote checks).
  if(root&&origRaw&&origRaw!==relPath&&family.test(origRaw)){
    const rawKey='rawmeta:'+origRaw
    let rawInfo=memo&&memo.has(rawKey)?memo.get(rawKey):undefined
    if(rawInfo===undefined){
      const rawBytes=fileBytes(root,origRaw,8*1024*1024)
      if(rawBytes&&!isBinaryBuffer(rawBytes)){
        const rawSha=hash(rawBytes)
        const rawMeta=extractSourceMeta(origRaw,rawBytes.toString('utf8'),null,null)
        rawInfo={sha256:rawSha,meta:rawMeta}
      }else{
        rawInfo=null
      }
      if(memo)memo.set(rawKey,rawInfo)
    }
    if(rawInfo){
      if(!origSha)origSha=rawInfo.sha256
      const rm=rawInfo.meta
      rawBodySha=rm.bodySha||''
      if(!diskUrl&&rm.canonicalUrl)diskUrl=rm.canonicalUrl
      if(!fam&&rm.sourceFamily)fam=rm.sourceFamily
      if(!fam&&diskUrl){try{fam=new URL(diskUrl).hostname.toLowerCase()}catch{}}
      arxivIds=[...new Set([...arxivIds,...rm.arxivIds])]
      refUrls=[...new Set([...refUrls,...rm.refUrls])]
      repostCue=repostCue||rm.repostCue
    }
  }
  return {canonicalUrl:diskUrl,sourceFamily:fam,originalRawPath:origRaw,originalSha256:origSha,bodySha,rawBodySha,arxivIds,refUrls,repostCue,firstH1,bodyHead:bodyClean.slice(0,1200)}
}
// Keep verified excerpts across the request, but retain only a bounded
// working set of full source pages. A selection can refer to many originals.
const fileCaches = new WeakMap()
function rememberFile(memo,key,entry,size) {
  if (!memo) return
  let cache = fileCaches.get(memo)
  if (!cache) {
    cache = {bytes:0,entries:new Map()}
    fileCaches.set(memo,cache)
  }
  while (cache.bytes + size > 24 * 1024 * 1024 && cache.entries.size) {
    const oldest = cache.entries.keys().next().value
    cache.bytes -= cache.entries.get(oldest)
    cache.entries.delete(oldest)
    memo.delete(oldest)
  }
  cache.bytes += size
  cache.entries.set(key,size)
  memo.set(key,entry)
}
function readVerifiedFile(root,relPath,sha256,memo){
  const p=typeof relPath==='string'?relPath.trim():''
  const want=typeof sha256==='string'?sha256.trim().toLowerCase():''
  if(!family.test(p)||!/^[a-f0-9]{64}$/.test(want))return null
  const cacheKey='file:'+p+'#'+want
  if(memo&&memo.has(cacheKey))return memo.get(cacheKey)
  const data=fileBytes(root,p,8*1024*1024)
  if(!data||isBinaryBuffer(data)||hash(data)!==want){
    if(memo)memo.set(cacheKey,null)
    return null
  }
  const text=data.toString('utf8')
  const lines=text.split('\n')
  const [link]=extractHeaderUrls(text).safeUrls
  const entry={
    path:p,sha256:want,text,lines,url:link||'',
    title:words(lines.find(l=>l.startsWith('# '))?.slice(2),100)||'来源页',
    group:p.startsWith('wiki/')?'来源页':p.startsWith('researchOS/')?'研究原件':'原件',
    meta:null,bodyRegions:null
  }
  rememberFile(memo,cacheKey,entry,data.length)
  return entry
}
function getBodyRegions(entry){
  if(!entry)return []
  if(!entry.bodyRegions)entry.bodyRegions=computeBodyRegions(entry.text,entry.path.startsWith('wiki/sources/'))
  return entry.bodyRegions
}
function fileMeta(entry,root=null,memo=null){
  if(!entry)return null
  if(!entry.meta)entry.meta=extractSourceMeta(entry.path,entry.text,root,memo)
  return entry.meta
}
function assessSourceIndependence(entries,root=null,memo=null){
  if(!entries.length)return {independentSources:0,independentFamilies:0,unknownFamilyGroups:0,repostCollapsed:false}
  const n=entries.length
  const parent=Array.from({length:n},(_,i)=>i)
  const find=x=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x]}return x}
  const union=(a,b)=>{const ra=find(a),rb=find(b);if(ra!==rb)parent[rb]=ra}
  const metas=entries.map(e=>({path:e.path,sha256:e.sha256,...fileMeta(e,root,memo)}))
  const owner=new Map()
  for(let i=0;i<n;i++){
    const m=metas[i]
    const keys=['sha:'+m.sha256,'path:'+m.path]
    if(m.bodySha)keys.push('body:'+m.bodySha)
    if(m.rawBodySha)keys.push('body:'+m.rawBodySha)
    if(m.originalSha256)keys.push('sha:'+m.originalSha256)
    if(m.canonicalUrl)keys.push('url:'+m.canonicalUrl)
    if(m.originalRawPath)keys.push('path:'+m.originalRawPath)
    for(const aid of m.arxivIds)keys.push('arxiv:'+aid)
    for(const k of keys){
      if(owner.has(k))union(i,owner.get(k))
      else owner.set(k,i)
    }
  }
  const nonRootRefs=metas.map(m=>new Set(m.refUrls.filter(u=>{
    try{const p=new URL(u).pathname;return p!==''&&p!=='/'}catch{return false}
  })))
  for(let i=0;i<n;i++){
    const refs=new Set(metas[i].refUrls)
    const head=metas[i].bodyHead.toLowerCase()
    const repost=metas[i].repostCue
    for(let j=0;j<n;j++){
      if(i===j)continue
      if(metas[j].canonicalUrl&&refs.has(metas[j].canonicalUrl)){union(i,j);continue}
      if(i<j&&nonRootRefs[i].size&&nonRootRefs[j].size){
        let shared=false
        for(const u of nonRootRefs[i])if(nonRootRefs[j].has(u)){shared=true;break}
        if(shared){union(i,j);continue}
      }
      const h1=metas[j].firstH1.toLowerCase()
      if(repost&&h1.length>=12&&head.includes(h1))union(i,j)
    }
  }
  const groups=new Map()
  for(let i=0;i<n;i++){
    const g=find(i)
    if(!groups.has(g))groups.set(g,[])
    groups.get(g).push(metas[i])
  }
  const knownFamilies=new Set()
  let unknownGroups=0
  for(const g of groups.values()){
    const fams=[...new Set(g.map(m=>m.sourceFamily).filter(Boolean))].sort()
    if(fams.length)knownFamilies.add(fams[0])
    else unknownGroups++
  }
  let independentSources=groups.size
  let independentFamilies=knownFamilies.size
  let repostCollapsed=false
  if(independentSources>=2&&metas.some(m=>m.repostCue)){
    independentSources=1
    independentFamilies=Math.min(independentFamilies,1)
    repostCollapsed=true
  }
  return {independentSources,independentFamilies,unknownFamilyGroups:unknownGroups,repostCollapsed}
}

function codePointLength(str){
  let n=0
  for(let i=0;i<str.length;i++){
    const c=str.charCodeAt(i)
    if(c>=0xD800&&c<=0xDBFF&&i+1<str.length){
      const next=str.charCodeAt(i+1)
      if(next>=0xDC00&&next<=0xDFFF)i++
    }
    n++
  }
  return n
}
function codePointToUtf16Offset(str,cpIndex){
  let cp=0,i=0
  while(cp<cpIndex&&i<str.length){
    const c=str.charCodeAt(i)
    if(c>=0xD800&&c<=0xDBFF&&i+1<str.length){
      const next=str.charCodeAt(i+1)
      if(next>=0xDC00&&next<=0xDFFF)i++
    }
    i++
    cp++
  }
  return cp===cpIndex?i:-1
}
function resolveSpanOffset(text,quote,start,end){
  if(!Number.isSafeInteger(start)||start<0)return -1
  if(end!=null&&(!Number.isSafeInteger(end)||end<=start))return -1
  // Prefer Python Unicode code-point offsets (A's verified start/end contract),
  // with fallback to JS UTF-16 code-unit offsets when end matches UTF-16 length.
  const cpLen=codePointLength(quote)
  if(end==null||end===start+cpLen){
    const uStart=codePointToUtf16Offset(text,start)
    if(uStart>=0&&text.startsWith(quote,uStart))return uStart
  }
  if((end==null||end===start+quote.length)&&start<=text.length&&text.startsWith(quote,start)){
    return start
  }
  return -1
}
function findQuotePositionsInBody(text,quote,regions){
  const needles=[quote]
  if(text.includes('\r')){
    const crlf=quote.replace(/\r?\n/g,'\r\n')
    if(crlf!==quote)needles.push(crlf)
  }
  for(const needle of needles){
    const hits=[]
    let pos=0
    while(true){
      const idx=text.indexOf(needle,pos)
      if(idx===-1)break
      if(inBodyRegions(regions,idx,idx+needle.length))hits.push(idx)
      pos=idx+1
    }
    if(hits.length)return hits
  }
  return []
}
function quoteMatchesBodyAtLine(text,lines,quote,line,regions){
  const qLines=quote.replace(/\r\n?/g,'\n').split('\n').length
  if(line<1||line+qLines-1>lines.length)return false
  let startOff=0
  for(let i=0;i<line-1;i++)startOff+=lines[i].length+1
  let endOff=startOff
  for(let i=line-1;i<line-1+qLines;i++)endOff+=lines[i].length+(i<lines.length-1?1:0)
  const slice=text.slice(startOff,endOff)
  const needles=[quote]
  if(slice.includes('\r')){
    const crlf=quote.replace(/\r?\n/g,'\r\n')
    if(crlf!==quote)needles.push(crlf)
  }
  for(const needle of needles){
    let pos=0
    while(true){
      const rel=slice.indexOf(needle,pos)
      if(rel===-1)break
      if(inBodyRegions(regions,startOff+rel,startOff+rel+needle.length))return true
      pos=rel+1
    }
  }
  return false
}
// A restricted excerpt stays null for every reader. Only the board counts
// distinguish it from a missing or changed source, without its text or path.
export function excerpt(root,ref,memo,diagnostic) {
  const file=readVerifiedFile(root,ref?.path,ref?.sha256,memo)
  if(!file)return null
  const {text,lines}=file
  const regions=getBodyRegions(file)
  if(!regions.length)return null
  let line=ref.line, quote=ref.quote
  if(typeof quote!=='string'||!quote.trim()||quote.length>1600)return null
  if(ref.start!=null||ref.end!=null){
    const at=resolveSpanOffset(text,quote,ref.start,ref.end)
    if(at<0||!inBodyRegions(regions,at,at+quote.length))return null
    const spanLine=text.slice(0,at).split('\n').length
    if(line!=null&&line!==spanLine)return null
    line=spanLine
  }else if(line==null){
    const bodyHits=findQuotePositionsInBody(text,quote,regions)
    if(bodyHits.length!==1)return null
    line=text.slice(0,bodyHits[0]).split('\n').length
  }else{
    if(!Number.isSafeInteger(line)||line<1||line>lines.length)return null
    if(!quoteMatchesBodyAtLine(text,lines,quote,line,regions))return null
  }
  if(!Number.isSafeInteger(line)||line<1||line>lines.length)return null
  const check=verifyQuoteAtLine(text,quote,line)
  if(!check.ok){
    if(check.restricted&&diagnostic)diagnostic.restricted=true
    return null
  }
  return {line,quote:check.excerpt,hash:file.sha256.slice(0,10),url:file.url,
    material:{path:file.path,sha256:file.sha256},
    title:words(ref.label,110)||file.title,
    group:file.group}
}

const PRIVATE_PATH_MARKERS = ['learningos/personal/','context/','/personal/','/private/','personal/watch.json','weread','见机']
const PRIVATE_TEXT_PATTERNS = [
  /(?:^|[\s`"'(\[（])learningos\/(?:personal|knowledge|views)\//i,
  /(?:^|[\s`"'(\[（])context\/(?:关注|目标|不关注|日报偏好|strategy|trends)(?:\.md)?/i,
  /(?:^|[\s`"'(\[（])memory\/lessons\//i,
  /阅读站\.sqlite/i,
  /\bwatch:\S+/i,
  /\b(?:ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|GEMINI_API_KEY)\b/i,
  /(?:^|[\s`"'(\[（])(?:\.\/)?\.env(?:\.[A-Za-z0-9_-]+)?(?=\s*[:=]|\/|中的|里|文件|$)/i,
  /(?:^|\/)(?:personal|private|weread|见机)(?:\/|$)/i,
]
const isPrivatePathLike = s => {
  if(typeof s!=='string')return true
  const p=s.replace(/\\/g,'/').trim().toLowerCase()
  if(!p)return false
  return p.startsWith('personal/')||p.startsWith('private/')||/(?:^|\/)\.\.(?:\/|$)/.test(p)||PRIVATE_PATH_MARKERS.some(m=>p.includes(m))
}
export function containsPrivateLeak(value,depth=0){
  if(depth>5||value==null)return false
  if(typeof value==='string'){
    return PRIVATE_TEXT_PATTERNS.some(re=>re.test(value))
  }
  if(Array.isArray(value)){
    for(const item of value.slice(0,60))if(containsPrivateLeak(item,depth+1))return true
    return false
  }
  if(typeof value==='object'){
    for(const [k,v] of Object.entries(value)){
      if(k==='sources'||k==='paths'||k==='library_refs')continue
      if(containsPrivateLeak(v,depth+1))return true
    }
  }
  return false
}

export const DISCIPLINE_NAMES = {
  hci:'人机交互',org:'组织行为',economics:'经济',engineering:'工程',
  learning:'学习',communication:'传播',institution:'制度',statistics:'统计'
}
const VIEW_NAMES = {needs:'需求视角',tech:'技术视角',product:'产品视角'}
const CROSS_OUTCOME_NAMES = {
  supports_original:'支持原说法',supports_objection:'支持异议',new_evidence:'补充新证据',
  need_more_material:'库内缺料待补',
  inconclusive:'尚无定论',unresolved:'保留分歧',no_new_evidence:'暂无新证',
  no_change:'维持原状',scope_mismatch:'口径不同',refuted:'反驳原说法',narrowed:'收窄适用范围'
}
export function disciplineName(raw){
  const s=words(raw,40)
  if(!s)return ''
  const low=s.toLowerCase()
  if(Object.hasOwn(DISCIPLINE_NAMES,low))return DISCIPLINE_NAMES[low]
  if(Object.values(DISCIPLINE_NAMES).includes(s))return s
  if(/[\u4e00-\u9fff]/.test(s))return s
  return ''
}
const viewName=v=>{const s=words(v,32).toLowerCase();return Object.hasOwn(VIEW_NAMES,s)?VIEW_NAMES[s]:''}
const crossOutcomeName=v=>{const s=words(v,40).toLowerCase();return Object.hasOwn(CROSS_OUTCOME_NAMES,s)?CROSS_OUTCOME_NAMES[s]:'交叉复核'}


export function verifyEvidenceRef(root,ref,memo){
  return inspectEvidenceRef(root,ref,memo).proof
}
function inspectEvidenceRef(root,ref,memo){
  const result={proof:null,restricted:false}
  if(!ref||typeof ref!=='object'||Array.isArray(ref)||isPrivateRecord(ref))return result
  const key=memo?'ref:'+JSON.stringify([ref.path,ref.sha256,ref.quote,ref.line??null,ref.start??null,ref.end??null,ref.label??null,ref.available_date??'']):''
  if(memo&&memo.has(key))return memo.get(key)
  const proof=excerpt(root,ref,memo,result)
  if(proof)result.proof=iso(ref.available_date)?{...proof,availableDate:ref.available_date}:proof
  if(memo)memo.set(key,result)
  return result
}

function cleanDisciplines(raw){
  return [...new Set(list(raw).map(d=>disciplineName(d)).filter(Boolean))].slice(0,12)
}
function cleanEvidenceChain(raw){
  if(typeof raw==='string'){
    const s=words(raw,3200)
    return s?[s]:[]
  }
  if(!Array.isArray(raw))return []
  const out=[]
  for(const item of raw.slice(0,20)){
    if(typeof item==='string'){
      const s=words(item,600)
      if(s)out.push(s)
    }else if(item&&typeof item==='object'&&!Array.isArray(item)){
      const head=words(item.step||item.stage||item.label||item.role,80)
      const body=words(item.text||item.claim||item.summary||item.note||item.finding||item.detail,600)
      const line=[head,body].filter(Boolean).join('：')
      if(line)out.push(line)
    }
  }
  return out
}

const MAX_SELECTION_BYTES = 12 * 1024 * 1024
const MAX_SELECTION_ITEMS = 2000
const MAX_SELECTION_LOOKUPS = 500


export function computeIsCarryOnly(insights,questions,mode='',roundtableQuestions=null){
  if(insights.length>0)return false
  if(questions.length>0)return questions.every(q=>q.isCarried)
  return mode==='carry_only'&&(roundtableQuestions===null||roundtableQuestions===0)
}
function parseQuestionCarryState(raw,day,boardMode=''){
  const id=typeof raw?.id==='string'?raw.id.trim():''
  const idDayMatch=/^rq-(\d{8})-/.exec(id)
  const idDay=idDayMatch?`${idDayMatch[1].slice(0,4)}-${idDayMatch[1].slice(4,6)}-${idDayMatch[1].slice(6,8)}`:''
  const pickDate=v=>iso(v)&&v<=day?v:''
  const createdDate=pickDate(raw?.created_date)||pickDate(raw?.origin_date)||pickDate(idDay)
  const explicitCarried=typeof raw?.is_carried==='boolean'?raw.is_carried:null
  const isCarryId=id.startsWith('rq-carry-')
  let isCarried=false,isNewToday=false,hasNewMaterial=false
  if(explicitCarried===true){
    isCarried=true
  }else if(explicitCarried===false){
    if(createdDate&&createdDate<day)hasNewMaterial=true
    else isNewToday=true
  }else if(isCarryId||(createdDate&&createdDate<day)||(!createdDate&&boardMode==='carry_only')){
    isCarried=true
  }else if(createdDate&&createdDate===day){
    isNewToday=true
  }
  return {createdDate,isCarried,isNewToday,hasNewMaterial}
}

const INACTIVE_BOARD_STATUS=new Set(['withdrawn','rejected','downgraded','paused','stopped','closed','expired','draft','incomplete','archived','dropped'])
const REJECTED_DISPOSITION=new Set(['reject','rejected','downgrade','downgraded','drop','dropped'])
function isRejectedBoardItem(raw){
  if(raw.withdrawn===true||raw.paused===true||raw.user_paused===true)return true
  const st=words(raw.status,40).toLowerCase()
  const ed=words(raw.editorial_status||raw.editor_action||raw.disposition,40).toLowerCase()
  return INACTIVE_BOARD_STATUS.has(st)||REJECTED_DISPOSITION.has(ed)
}
function extractPendingRef(raw){
  const rawPid=raw?.pending_id
  const hasRawPid=rawPid!==undefined&&rawPid!==null&&rawPid!==''
  const pid=typeof rawPid==='string'&&qid.test(rawPid.trim())?rawPid.trim():''
  if(hasRawPid&&!pid)return {pending_id:'',pending_round:null,invalid:true}
  const rawRound=raw?.pending_round
  const hasRawRound=rawRound!==undefined&&rawRound!==null&&rawRound!==''
  if(hasRawRound){
    if(!pid||!Number.isSafeInteger(rawRound)||rawRound<1)return {pending_id:pid,pending_round:null,invalid:true}
    return {pending_id:pid,pending_round:rawRound,invalid:false}
  }
  return {pending_id:pid,pending_round:null,invalid:false}
}
function extractJudgmentRef(raw){
  const j=raw?.judgment
  const hasRawJ=j!==undefined&&j!==null&&j!==''
  if(typeof j==='string'&&slug.test(j.trim())){
    const rawV=raw.judgment_version!==undefined?raw.judgment_version:raw.version
    const hasRawV=rawV!==undefined&&rawV!==null&&rawV!==''
    if(hasRawV&&!existsVersion(rawV))return {judgment:j.trim(),judgment_version:null,invalid:true}
    return {judgment:j.trim(),judgment_version:hasRawV?rawV:null,invalid:false}
  }
  if(j&&typeof j==='object'&&!Array.isArray(j)&&typeof j.id==='string'&&slug.test(j.id.trim())){
    const rawV=j.version!==undefined?j.version:raw.judgment_version
    const hasRawV=rawV!==undefined&&rawV!==null&&rawV!==''
    if(hasRawV&&!existsVersion(rawV))return {judgment:j.id.trim(),judgment_version:null,invalid:true}
    return {judgment:j.id.trim(),judgment_version:hasRawV?rawV:null,invalid:false}
  }
  if(hasRawJ)return {judgment:'',judgment_version:null,invalid:true}
  if(raw?.judgment_version!==undefined&&raw.judgment_version!==null&&raw.judgment_version!==''){
    return {judgment:'',judgment_version:null,invalid:true}
  }
  return {judgment:'',judgment_version:null,invalid:false}
}
function buildSourceIndexMap(sources){
  const byPath=new Map(),byKey=new Map()
  sources.forEach((s,idx)=>{
    const p=s?.material?.path
    const sha=s?.material?.sha256
    if(!p)return
    if(!byPath.has(p))byPath.set(p,[])
    byPath.get(p).push(idx+1)
    if(sha){
      const k=p+'#'+sha
      if(!byKey.has(k))byKey.set(k,[])
      byKey.get(k).push(idx+1)
    }
  })
  return {byPath,byKey}
}
function mapSourceRefsToIndexes(rawRefs,rawPaths,indexMap){
  const out=[]
  const push=hits=>{if(hits)for(const idx of hits)if(!out.includes(idx))out.push(idx)}
  for(const ref of list(rawRefs).slice(0,12)){
    if(!ref||typeof ref!=='object'||Array.isArray(ref))continue
    const p=typeof ref.path==='string'?ref.path.trim():''
    const sha=typeof ref.sha256==='string'?ref.sha256.trim().toLowerCase():''
    if(p&&sha&&indexMap.byKey.has(p+'#'+sha))push(indexMap.byKey.get(p+'#'+sha))
    else if(p&&indexMap.byPath.has(p))push(indexMap.byPath.get(p))
  }
  if(!out.length){
    for(const p of list(rawPaths).slice(0,12)){
      if(typeof p!=='string')continue
      push(indexMap.byPath.get(p.trim()))
    }
  }
  return out
}
function sanitizeDisciplineFindings(raw,indexMap){
  const out=[]
  for(const item of list(raw).slice(0,12)){
    if(!item||typeof item!=='object'||Array.isArray(item)||isPrivateRecord(item))continue
    const finding=words(item.finding,600)
    if(!finding||containsPrivateLeak(finding))continue
    out.push({
      discipline:disciplineName(item.discipline),
      view:viewName(item.view),
      inquiryId:words(item.inquiry_id,80),
      proposalId:words(item.proposal_id,80),
      finding,
      sourceIndexes:mapSourceRefsToIndexes(item.source_refs,item.source_paths,indexMap)
    })
  }
  return out
}
function sanitizeCrossDiscussion(raw,indexMap,findings=[]){
  const findingByInquiry=new Map()
  for(const f of findings){
    if(f.inquiryId&&f.finding&&!findingByInquiry.has(f.inquiryId))findingByInquiry.set(f.inquiryId,f)
  }
  const out=[]
  for(const item of list(raw).slice(0,12)){
    if(!item||typeof item!=='object'||Array.isArray(item)||isPrivateRecord(item))continue
    const inquiryId=words(item.inquiry_id,80)
    const linkedFinding=inquiryId?findingByInquiry.get(inquiryId):null
    const originalClaim=words(item.original_claim,600)||linkedFinding?.finding||''
    const objection=words(item.objection,600)
    const revisedClaim=words(item.revised_claim,600)
    const summary=words(item.summary,800)
    const unresolved=words(item.unresolved,500)
    const originSourceIndexes=mapSourceRefsToIndexes(item.origin_source_refs,item.origin_source_paths,indexMap)
    const newSourceIndexes=mapSourceRefsToIndexes(item.new_source_refs,item.new_source_paths,indexMap)
    if(!originalClaim&&!objection&&!revisedClaim&&!summary&&!unresolved&&!newSourceIndexes.length)continue
    if(containsPrivateLeak(originalClaim)||containsPrivateLeak(objection)||containsPrivateLeak(revisedClaim)||containsPrivateLeak(summary)||containsPrivateLeak(unresolved))continue
    out.push({
      inquiryId,
      originView:viewName(item.origin_view)||linkedFinding?.view||'',
      originDiscipline:disciplineName(item.origin_discipline)||linkedFinding?.discipline||'',
      responderView:viewName(item.responder_view),
      responderDiscipline:disciplineName(item.responder_discipline),
      outcome:crossOutcomeName(item.outcome),
      addedIndependentSource:item.added_independent_source===true&&newSourceIndexes.length>0,
      responderCountedIndependent:item.responder_counted_independent===true&&newSourceIndexes.length>0,
      originSourceIndexes:originSourceIndexes.length?originSourceIndexes:(linkedFinding?.sourceIndexes||[]),
      newSourceIndexes,
      originalClaim,
      objection,
      revisedClaim,
      summary,
      unresolved
    })
  }
  return out
}
function sanitizeProvenance(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const sessions=Number.isSafeInteger(raw.independent_sessions)&&raw.independent_sessions>=0?raw.independent_sessions:null
  const contributingViews=[...new Set(list(raw.contributing_views).map(viewName).filter(Boolean))]
  const independentViews=[...new Set(list(raw.independent_views).map(viewName).filter(Boolean))]
  const proposalIds=[...new Set(list(raw.proposal_ids).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()).slice(0,12))]
  const inquiryIds=[...new Set(list(raw.inquiry_ids).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()).slice(0,12))]
  const attemptId=words(raw.attempt_id,80)
  const effectiveSessions=sessions===null?null:
    independentViews.length>0?Math.min(sessions,independentViews.length):
    contributingViews.length>0?Math.min(sessions,contributingViews.length):sessions
  return {independentSessions:sessions,effectiveSessions,contributingViews,independentViews,proposalIds,inquiryIds,attemptId}
}
function verifyBoardInsight(root,raw,memo){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return {status:'invalid'}
  if(isPrivateRecord(raw))return {status:'private'}
  if(isRejectedBoardItem(raw))return {status:'exited'}
  const id=typeof raw.id==='string'?raw.id.trim():''
  if(!boardItemId.test(id)||isPrivatePathLike(id))return {status:'invalid'}
  const title=words(raw.title,240),signal=words(raw.signal,1200),hypothesis=words(raw.hypothesis,1800)
  const reasoning=words(raw.reasoning,3200),alternative=words(raw.alternative,2000)
  const decision=words(raw.decision,1400),withdrawIf=words(raw.withdraw_if,1400)
  const rawSources=Array.isArray(raw.sources)?raw.sources:null
  if(!title||!signal||!hypothesis||!reasoning||!alternative||!decision||!withdrawIf||
     signal===hypothesis||!rawSources||rawSources.length<2||rawSources.length>30){
    return {status:'invalid'}
  }
  const prov=sanitizeProvenance(raw.provenance)
  // Missing or zero-session sealed provenance cannot be promoted to a research insight.
  if(!prov||prov.effectiveSessions===null||prov.effectiveSessions<1)return {status:'invalid'}
  const verified=[],fileEntries=[]
  for(const ref of rawSources){
    const {proof,restricted}=inspectEvidenceRef(root,ref,memo)
    if(!proof)return {status:restricted?'restricted':'invalid'}
    const fe=readVerifiedFile(root,proof.material.path,proof.material.sha256,memo)
    if(!fe)return {status:'invalid'}
    verified.push(proof)
    fileEntries.push(fe)
  }
  const ind=assessSourceIndependence(fileEntries,root,memo)
  // Require >=2 independent source groups AND >=2 known independent families without repost collapse.
  if(ind.independentSources<2||ind.independentFamilies<2||ind.repostCollapsed){
    return {status:'invalid'}
  }
  const indexMap=buildSourceIndexMap(verified)
  const findings=sanitizeDisciplineFindings(raw.discipline_findings,indexMap)
  const cross=sanitizeCrossDiscussion(raw.cross_discussion,indexMap,findings)
  const hasSealedLineage=prov.independentViews.length>0||prov.contributingViews.length>0||
    prov.proposalIds.length>0||prov.inquiryIds.length>0||findings.length>0||cross.length>0
  if(!hasSealedLineage)return {status:'invalid'}
  const singlePerspective=prov.effectiveSessions===1
  const rawDisciplines=cleanDisciplines(raw.disciplines)
  const disciplines=singlePerspective&&rawDisciplines.length>1?rawDisciplines.slice(0,1):rawDisciplines
  if(!disciplines.length)return {status:'invalid'}
  const pref=extractPendingRef(raw)
  const jref=extractJudgmentRef(raw)
  if(pref.invalid||jref.invalid)return {status:'invalid'}
  return {
    status:'ok',
    item:{
      id,title,signal,hypothesis,reasoning,alternative,decision,withdraw_if:withdrawIf,
      disciplines,
      author_explanation:words(raw.author_explanation,2400),
      evidence_chain:cleanEvidenceChain(raw.evidence_chain),
      discussion:words(raw.discussion,3200),
      discipline_findings:findings,
      cross_discussion:cross,
      provenance:prov,
      singlePerspective,
      independentSources:ind.independentSources,
      independentFamilies:ind.independentFamilies,
      pending_id:pref.pending_id,
      pending_round:pref.pending_round,
      judgment:jref.judgment,
      judgment_version:jref.judgment_version,
      sources:verified,
      materials:verified.map(s=>s.material)
    }
  }
}
function verifyBoardQuestion(root,raw,day,memo,boardMode=''){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return {status:'invalid'}
  if(isPrivateRecord(raw))return {status:'private'}
  if(isRejectedBoardItem(raw))return {status:'exited'}
  const id=typeof raw.id==='string'?raw.id.trim():''
  if(!boardItemId.test(id)||isPrivatePathLike(id))return {status:'invalid'}
  const text=words(raw.question,800),observation=words(raw.observation,1800)
  const rawSources=Array.isArray(raw.sources)?raw.sources:null
  if(!text||!observation||!rawSources||!rawSources.length||rawSources.length>30){
    return {status:'invalid'}
  }
  const verified=[]
  for(const ref of rawSources){
    const {proof,restricted}=inspectEvidenceRef(root,ref,memo)
    if(!proof)return {status:restricted?'restricted':'invalid'}
    verified.push(proof)
  }
  const indexMap=buildSourceIndexMap(verified)
  const findings=sanitizeDisciplineFindings(raw.discipline_findings,indexMap)
  const cross=sanitizeCrossDiscussion(raw.cross_discussion,indexMap,findings)
  const prov=sanitizeProvenance(raw.provenance)
  const pref=extractPendingRef(raw)
  const jref=extractJudgmentRef(raw)
  if(pref.invalid||jref.invalid)return {status:'invalid'}
  const expires=iso(raw.expires)?raw.expires:''
  const {createdDate,isCarried,isNewToday,hasNewMaterial}=parseQuestionCarryState(raw,day,boardMode)
  const today=dateKey()
  return {
    status:'ok',
    item:{
      id,
      subject:words(raw.subject,160),
      question:text,
      observation,
      source_requirement:words(raw.source_requirement,800),
      expires,
      expired:!!(expires&&expires<day),
      expiredToday:!!(expires&&expires<today),
      createdDate,
      isCarried,
      isNewToday,
      hasNewMaterial,
      singlePerspective:prov?.effectiveSessions===1,
      disciplines:cleanDisciplines(raw.disciplines),
      author_explanation:words(raw.author_explanation,2400),
      withdraw_if:words(raw.withdraw_if,1400),
      pending_id:pref.pending_id,
      pending_round:pref.pending_round,
      judgment:jref.judgment,
      judgment_version:jref.judgment_version,
      discussion:words(raw.discussion,3200),
      discipline_findings:findings,
      cross_discussion:cross,
      provenance:prov,
      sources:verified,
      materials:verified.map(s=>s.material)
    }
  }
}

function parseSelectionItem(root,raw,memo){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return {status:'invalid'}
  if(isPrivateRecord(raw))return {status:'private'}
  const id=words(raw.id,140)
  const state=words(raw.state,60)
  if(!id||!state||isPrivatePathLike(id)||containsPrivateLeak(id))return {status:'invalid'}
  const title=words(raw.title,160),subject=words(raw.subject,80),reason=words(raw.reason,500)
  if(containsPrivateLeak(title)||containsPrivateLeak(subject)||containsPrivateLeak(reason))return {status:'private'}
  const rawSources=Array.isArray(raw.sources)?raw.sources:[]
  const verifiedSources=[]
  let invalidSourceCount=0
  for(const ref of rawSources.slice(0,12)){
    const proof=verifyEvidenceRef(root,ref,memo)
    if(proof)verifiedSources.push(proof)
    else invalidSourceCount++
  }
  const rawLibRefs=Array.isArray(raw.library_refs)?raw.library_refs:[]
  const verifiedLibRefs=[]
  for(const lr of rawLibRefs.slice(0,6)){
    if(!lr||typeof lr!=='object'||isPrivateRecord(lr))continue
    const fe=readVerifiedFile(root,lr.path,lr.sha256,memo)
    if(fe)verifiedLibRefs.push({title:fe.title,group:fe.group,hash:fe.sha256.slice(0,10),url:fe.url,runDate:iso(lr.run_date)?lr.run_date:'',lightOnly:lr.light_only===true})
  }
  const recipients=list(raw.recipients).slice(0,12).map(r=>words(r,120)).filter(r=>r&&!containsPrivateLeak(r)&&!isPrivatePathLike(r))
  const judgmentRec=recipients.find(r=>r.startsWith('judgment:'))
  const jSlug=judgmentRec?judgmentRec.slice(9):''
  const rawPid=typeof raw.pending_id==='string'&&qid.test(raw.pending_id.trim())?raw.pending_id.trim():''
  const rawPround=raw.pending_round
  const hasRawPround=rawPround!==undefined&&rawPround!==null&&rawPround!==''
  if(hasRawPround&&(!Number.isSafeInteger(rawPround)||rawPround<1))return {status:'invalid'}
  const rawJver=raw.judgment_version
  const hasRawJver=rawJver!==undefined&&rawJver!==null&&rawJver!==''
  if(hasRawJver&&!existsVersion(rawJver))return {status:'invalid'}
  const effectiveState=rawSources.length>0&&!verifiedSources.length&&!['invalid_source','paused','stopped','closed','expired','excluded','already_consumed'].includes(state)?'invalid_source':state
  return {
    status:'ok',
    item:{
      id,title,subject,reason,
      state:effectiveState,
      origin:words(raw.origin,40),
      readingMode:words(raw.reading_mode,32),
      pending_id:rawPid,
      pending_round:hasRawPround?rawPround:null,
      judgment:slug.test(jSlug)?jSlug:'',
      judgment_version:hasRawJver?rawJver:null,
      recipients,
      disciplines:cleanDisciplines(raw.disciplines),
      sources:verifiedSources,
      invalidSourceCount,
      libraryRefs:verifiedLibRefs,
      matchedCount:list(raw.matched_records).length,
      queuedCount:list(raw.queued_records).length
    }
  }
}
function parsePendingLookupEntry(root,raw,memo){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||isPrivateRecord(raw))return null
  const pid=typeof raw.pending_id==='string'?raw.pending_id.trim():''
  if(!qid.test(pid))return null
  if(!Number.isSafeInteger(raw.round)||raw.round<1)return null
  if(!Number.isSafeInteger(raw.version)||raw.version<0)return null
  const files=[]
  const seen=new Set()
  for(const p of list(raw.paths).slice(0,6)){
    if(!p||typeof p!=='object'||isPrivateRecord(p))continue
    const fe=readVerifiedFile(root,p.path,p.sha256,memo)
    if(!fe||seen.has(fe.path+'#'+fe.sha256))continue
    seen.add(fe.path+'#'+fe.sha256)
    files.push({title:fe.title,group:fe.group,hash:fe.sha256.slice(0,10),url:fe.url,material:{path:fe.path,sha256:fe.sha256}})
  }
  if(!files.length)return null
  return {
    pending_id:pid,
    round:raw.round,
    version:raw.version,
    files
  }
}
export function researchSelection(root,day){
  if(!iso(day)||day>dateKey())return null
  const data=recordJSON(root,'runs/pipeline/'+day+'/research/selection.json',MAX_SELECTION_BYTES)
  if(!data||typeof data!=='object'||Array.isArray(data)||isPrivateRecord(data)||data.date!==day||!Array.isArray(data.items))return null
  const memo=new Map()
  const items=[],pendingLookup=[]
  const seenLookup=new Set()
  let skipped=0
  for(const raw of data.items.slice(0,MAX_SELECTION_ITEMS)){
    const res=parseSelectionItem(root,raw,memo)
    if(res.status==='ok')items.push(res.item)
    else if(res.status==='invalid')skipped++
  }
  for(const raw of list(data.pending_lookup).slice(0,MAX_SELECTION_LOOKUPS)){
    const entry=parsePendingLookupEntry(root,raw,memo)
    if(entry&&!seenLookup.has(entry.pending_id)){
      seenLookup.add(entry.pending_id)
      pendingLookup.push(entry)
    }
  }
  const applied=data.applied&&typeof data.applied==='object'&&!Array.isArray(data.applied)?{
    at:words(data.applied.at,40),
    queuedDemands:Number(data.applied.queued_demands)||0,
    queuedTotal:Number(data.applied.queued_total)||0
  }:null
  return {
    date:day,
    createdAt:typeof data.created_at==='string'?data.created_at:'',
    boardDate:iso(data.board_date)?data.board_date:'',
    applied,
    items,
    pendingLookup,
    skipped
  }
}

export { verifyBoardInsight, verifyBoardQuestion, isRejectedBoardItem, parseQuestionCarryState }

// Source claim references require both the indexed record ID and the original digest.
const sourceClaim=/^(wiki\/sources\/(\d{4}\/\d\d\/\d\d)\/[^/\\#\x00-\x1f]+-([a-f0-9]{8})\.md)#(c[1-9]\d{0,5})$/
const body=/^raw\/bodies\/(?:legacy-agentos\/)?(\d{4}-\d\d-\d\d)\/([a-f0-9]{16})-([a-f0-9]{16})\.md$/
const sha=hash
export function claimAddress(key){
  const hit=typeof key==='string'&&key.length<=600&&sourceClaim.exec(key)
  if(!hit||!iso(hit[2].replaceAll('/','-')))return null
  return {page:hit[1],prefix:hit[3],claim:hit[4]}
}
export function originalPrefix(path){
  return typeof path==='string'?body.exec(path)?.[2].slice(0,8):undefined
}
function loadPair(root,ref,stats){
  const read=(path,max)=>{
    const bytes=fileBytes(root,path,max)
    if(bytes){stats.reads++;stats.bytes+=bytes.length}
    return bytes
  }
  const file=read(ref.page,2*1024*1024)
  if(!file)return
  const md=file.toString('utf8').replaceAll('\r\n','\n')
  const header=/^---\n([\s\S]*?)\n---\n/.exec(md)
  if(!header)return
  const head=header[1]
  const files=[...head.matchAll(/^    resource: "([^"\n]+)"$/gm)]
  const ids=[...head.matchAll(/^  record_id: "([a-f0-9]{64})"$/gm)]
  if(files.length!==1||ids.length!==1||!ids[0][1].startsWith(ref.prefix))return
  const resource=files[0][1]
  if(!/^\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/raw\/bodies\//.test(resource))return
  const path=posix.normalize(posix.join(posix.dirname(ref.page),resource))
  const parts=body.exec(path)
  if(!parts||resource!=='../../../../../'+path||!iso(parts[1])||!ids[0][1].startsWith(parts[2]))return
  const bytes=read(path,8*1024*1024)
  if(!bytes)return
  const sha256=sha(bytes)
  if(!sha256.startsWith(parts[3]))return
  const raw=bytes.toString('utf8').replaceAll('\r\n','\n')
  const claims=new Map()
  for(const block of md.slice(header[0].length).split(/^#{1,3} /m)){
    const id=/^(c[1-9]\d{0,5}) · [^\n]+/.exec(block)?.[1]
    if(!id)continue
    claims.set(id,claims.has(id)?null:block.split('\n').filter(line=>line.startsWith('> ')).map(line=>line.slice(2).trim()))
  }
  const [url]=extractHeaderUrls(raw).safeUrls
  const title=words(raw.split('\n').find(line=>line.startsWith('# '))?.slice(2),140)||'来源原件'
  return {claims,raw,title,url:url||'',material:{path,sha256},pageSha:sha(file)}
}
function passage(pair,id){
  const quotes=pair?.claims.get(id)
  if(!quotes?.length)return null
  for(const q of quotes){
    if(q.length<8||q.length>1600)continue
    const i=pair.raw.indexOf(q)
    if(i<0||pair.raw.indexOf(q,i+1)>=0)continue
    const line=pair.raw.slice(0,i).split('\n').length
    const result=verifyQuoteAtLine(pair.raw,q,line)
    if(result.ok)return {claim:id,group:'来源页 '+id+' 对应原件',line,quote:result.excerpt,
      hash:pair.material.sha256.slice(0,10),material:pair.material,pageSha:pair.pageSha,
      title:pair.title,url:pair.url}
  }
  return null
}

export function resolveClaims(root,keys,{reuse=true}={}){
  const rows=Array(keys.length).fill(null)
  const ranges=new Map(),stats={reads:0,bytes:0,pairs:0,matches:0}
  keys.forEach((key,index)=>{
    const item=claimAddress(key)
    if(!item)return
    const group=reuse?item.page:index
    if(!ranges.has(group))ranges.set(group,[])
    ranges.get(group).push({...item,index})
  })
  // Read one source page and its original, verify each requested passage
  // independently, then release the raw body before opening the next pair.
  for(const group of ranges.values()){
    const pair=loadPair(root,group[0],stats)
    if(!pair)continue
    stats.pairs++
    for(const ref of group){
      const p=passage(pair,ref.claim)
      if(p){rows[ref.index]=p;stats.matches++}
    }
  }
  return {rows,stats}
}
