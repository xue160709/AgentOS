import type { LibraryDocument, LibraryPreview, LibraryTarget } from '../../src/library-contract'
import { libraryTerms } from './indexer'
import { isLibraryImage, type LibraryFileContent } from './reader'

const isPdf = (doc: LibraryDocument) => /\.pdf$/i.test(doc.name)
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
const bound = (n: number | undefined, max: number) => Math.max(1, Math.min(n || 1, max))

export function previewContent(doc: LibraryDocument, body: LibraryFileContent, target: LibraryTarget): LibraryPreview {
  const page = bound(target.page, body.pages.length)
  const lines = body.pages[page - 1].split('\n')
  const startLine = bound(target.line, lines.length)
  const pdf = isPdf(doc)
  const text = pdf ? body.pages[page-1] : lines.slice(startLine-1, startLine+199).join('\n')
  return {
    ...(body.image ? { image: body.image } : {}),
    text: text.slice(0, 160_000), startLine, lineCount: lines.length,
    page, pageCount: body.pages.length, revision:doc.revision,
    truncated: !!body.truncated || text.length > 160_000, scanned: !!body.scanned,
  }
}

export type Passage = LibraryTarget & {
  name: string; text: string; citation: string; truncated: boolean; nextLine?: number
}

function excerpt(doc: LibraryDocument, start: number, end: number, text: string, truncated: boolean): Passage {
  const pdf = isPdf(doc)
  const range = start === end ? String(start) : start + '-' + end
  const image = isLibraryImage(doc.name)
  const position = image ? 'image' : pdf ? 'p' + start : 'L' + range
  const label = image ? '图片' : pdf ? '第 ' + start + ' 页' : '第 ' + range + ' 行'
  const name = doc.name.replace(/[\[\]\\`<>*_\r\n]/g,' ').trim().slice(0,150)
  return {
    documentId:doc.id, revision:doc.revision, name, text, truncated,
    ...(image ? {} : pdf ? {page:start} : {line:start, endLine:end}),
    citation: '[' + name + ' · ' + label + '](#agentos-library/' + doc.id + '/' + doc.revision + '/' + position + ')',
  }
}

// 工具续读按真实页或行号取原文。越界不返回其它位置，避免制造看似有效的引文。
export function readPassage(doc: LibraryDocument, body: LibraryFileContent, start=1, end?:number): Passage {
  const pdf = isPdf(doc)
  const rows = pdf ? body.pages : body.pages[0].split('\n')
  if (start < 1 || start > rows.length || (end && (end < start || end > rows.length || pdf && end !== start))) {
    throw Error('library-invalid')
  }
  const until = pdf ? start : Math.min(rows.length, start + 99, end ?? start + 99)
  const text = rows.slice(start-1, until).join('\n')
  const limited = text.slice(0, 8000)
  const last = pdf ? start : start + limited.split('\n').length - 1
  const more = !pdf && last < (end ?? rows.length)
  const hit = excerpt(doc,start,last,limited,!!body.truncated || limited.length < text.length || more)
  if (more) hit.nextLine = last + 1
  return hit
}

// 索引可能误命中，只有在原文中找到实际词句才作为依据。短问句优先命中完整短语。
const generic = /^(?:问题|什么|一些|分析|总结|资料|文件|内容|文档|说明|你好|这个|一下|我的|相关|里面|如果|需要|用户|方法|看看|可以|是的|继续|好的|请问|东西|使用|give|help|issue|problem|file|files|document|library|question|tell|show|summarize|explain|this|that|with|and|from|does|here|have|you|are|there)$/i

// 只有整个标题出现在问题中，或明确查找文件名时，才把没有正文匹配的开头作为依据。
export function matchesLibraryTitle(name: string, query: string, automatic: boolean) {
  const q = normalize(query.trim())
  if (!q) return false
  const file = normalize(name)
  const title = file.replace(/\.[^.]+$/, '').trim()
  return q.includes(file) || (file.includes(q) && (!automatic || q.length > 1 && !generic.test(q))) ||
    (title.length >= 2 && !generic.test(title) && q.includes(title))
}

export function findPassage(doc: LibraryDocument, body: LibraryFileContent, query: string, fallback = false, automatic = false): Passage | undefined {
  // 主动推荐的门槛高于用户明确输入的搜索。只有泛词相关时保留目录即可。
  const terms = libraryTerms(query).filter(term => !automatic || (term.length > 1 && !generic.test(term)))
  const pdf = isPdf(doc)
  let best: {score:number; page:number; at:number} | undefined
  for (let p=0; p<body.pages.length; p++) {
    const text = body.pages[p]
    if (!text.trim()) continue
    if (!best && fallback) best = {score:0, page:p, at:text.search(/\S/)}
    if (!terms.length) continue
    // 在重叠的小窗口中评分，避免文件开头的零星匹配压过后面的完整答案。
    for (let offset=0; offset<text.length;) {
      const sample = text.slice(offset,offset+600)
      const window = pdf ? sample : sample.split('\n',10).join('\n')
      const next = window.length < sample.length ? Math.max(1,window.lastIndexOf('\n') + 1) : 480
      const normalized = normalize(window)
      let score = 0, first = -1
      for (const term of terms) {
        const pos = normalized.indexOf(term)
        if (pos < 0) continue
        score += Math.min(term.length,32) ** 2
        if (first < 0 || pos < first) first = pos
      }
      if (score > (best?.score ?? 0)) {
        // 折叠空格会改变偏移；用原始位置计算行号。
        let at = first
        if (normalized.length !== window.length) {
          let low = 0, high = window.length
          while (low < high) {
            const mid = (low + high) >> 1
            if (normalize(window.slice(0,mid)).length <= first) low = mid+1
            else high = mid
          }
          at = Math.max(0, low-1)
        }
        best = {score, page:p, at:offset+at}
      }
      if (offset + window.length >= text.length) break
      offset += next
    }
  }
  if (!best) return
  const text = body.pages[best.page]
  const left = Math.max(0,best.at-380)
  const start = pdf ? left : Math.max(left,text.lastIndexOf('\n', best.at-1)+1)
  const part = text.slice(start,start+1150)
  const line = pdf ? best.page+1 : 1 + (text.slice(0,start).match(/\n/g)?.length ?? 0)
  const clip = pdf ? part : part.split('\n',10).join('\n').trimEnd()
  return excerpt(doc,line,pdf ? line : line + clip.split('\n').length-1,clip,
    !!body.truncated || start > 0 || start + clip.length < text.length)
}
