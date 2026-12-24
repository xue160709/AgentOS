import { randomUUID } from 'node:crypto'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'

const tags = new Set((
  'article main section div p span h1 h2 h3 h4 h5 h6 strong b i em u s del ins mark sup sub small ' +
  'br hr wbr figure figcaption img a ul ol li dl dt dd pre code samp kbd blockquote q cite ' +
  'table thead tbody tfoot tr th td caption colgroup col'
).split(' '))
const voids = new Set(['br', 'wbr', 'hr', 'col', 'img'])
const styles = new Set((
  'font-size font-family font-weight font-style line-height letter-spacing word-spacing text-align text-indent text-decoration ' +
  'white-space overflow-wrap word-wrap word-break vertical-align color background background-color box-sizing ' +
  'display width max-width height max-height border-collapse table-layout list-style-type border-radius box-shadow ' +
  'margin margin-left margin-top margin-right margin-bottom padding padding-left padding-top padding-right padding-bottom ' +
  'border border-left border-top border-bottom border-right border-width border-style border-color'
).split(' '))
const styleFunctions = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'linear-gradient', 'min', 'max', 'clamp'])
const MB = 1024 * 1024
const forbiddenControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g

export function plainText(value: unknown) {
  if (typeof value !== 'string' || value.length > 4 * MB) throw new Error('文字过大或格式无效。')
  return value.replace(forbiddenControl, '')
}

export function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function webAddress(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 2048 || !/^https?:\/\/[^/\\\s]/i.test(input) ||
      /[\u0000-\u0020\u007f\\\u202a-\u202e\u2066-\u2069]/.test(input)) return
  try {
    const parsed = new URL(input)
    if (parsed.username || parsed.password || !parsed.hostname || parsed.href.length > 2048) return
    return parsed.href
  } catch { return }
}

// Rebuild declarations rather than forwarding article CSS. No URLs, escapes,
// generated content, selectors, arbitrary functions or positioning in the result.
function inlineStyle(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return ''
  const declarations: string[] = []
  for (const declaration of value.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 1) continue
    const name = declaration.slice(0, colon).trim().toLowerCase()
    const body = declaration.slice(colon + 1).trim()
    if (!styles.has(name) || !body || body.length > 512 || !/^[\p{L}\p{N} .,#%()/'"-]+$/u.test(body)) continue
    const calls = [...body.matchAll(/([a-z0-9_-]+)\s*\(/gi)]
    if (calls.some(match => !styleFunctions.has(match[1].toLowerCase())) ||
        calls.length !== body.split('(').length - 1 || calls.length !== body.split(')').length - 1) continue
    if (name === 'display' && !/^(?:block|inline|inline-block|list-item|table|table-cell|table-row)$/.test(body)) continue
    if (/^(?:width|height|font-size|line-height|max-width|max-height)$/.test(name) && /^0+(?:\.0+)?(?:[a-z%]+)?$/i.test(body)) continue
    declarations.push(name + ':' + body)
  }
  return declarations.join(';')
}

function rasterSignature(mime: string, base64: string) {
  if (base64.length % 4 || base64.length < 16) return false
  const bytes = Buffer.from(base64.slice(0, 24), 'base64')
  switch (mime) {
    case 'png': return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    case 'jpeg': return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
    case 'gif': return /^GIF8[79]a/.test(bytes.toString('ascii', 0, 6))
    case 'webp': return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    default: return false
  }
}

type ArticleNode = ReturnType<typeof fromHtmlIsomorphic>['children'][number]

/** Parse untrusted markup as data in Main. Only this reconstructed fragment is
 * copied to another application or handed to the isolated print renderer. */
export function cleanArticle(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 64 * MB) throw new Error('文章内容过大或格式无效。')
  const pictures = new Map<string, string>()
  const prefix = 'image-' + randomUUID() + '-'
  // Large diagram snapshots need not pass through the tree parser. A marker
  // is meaningful only for this call and only inside the src of an img.
  const input = raw.replace(/(\ssrc\s*=\s*["'])data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]+={0,2})(?=["'])/gi,
    (_all, attr: string, format: string, bytes: string) => {
      const mime = format.toLowerCase()
      if (!rasterSignature(mime, bytes)) return attr
      if (pictures.size >= 256) throw new Error('请减少图片数量再导出。')
      const key = prefix + pictures.size
      pictures.set(key, 'data:image/' + mime + ';base64,' + bytes)
      return attr + key
    })
  if (input.length > 2 * MB || (input.match(/</g)?.length || 0) > 30000) throw new Error('正文太长，请分段导出。')
  const tree = fromHtmlIsomorphic(input, { fragment: true })
  let imageCount = 0
  let preview = ''
  function render(node: ArticleNode, depth = 0): string {
    if (depth > 96) throw new Error('正文嵌套过深，请简化排版。')
    if (node.type === 'text') {
      const text = plainText(node.value)
      if (preview.length < 200 && text.trim()) preview += text.trim().slice(0, 200) + ' '
      return escapeHtml(text)
    }
    if (node.type !== 'element' || !tags.has(node.tagName)) return ''
    const { tagName: tag, properties: attrs } = node
    let html = '<' + tag
    const style = inlineStyle(attrs.style)
    if (style) html += ' style="' + escapeHtml(style) + '"'
    if (tag === 'a') {
      const address = webAddress(attrs.href)
      if (address) html += ' href="' + escapeHtml(address) + '" rel="noreferrer noopener"'
    }
    if (tag === 'img') {
      const src = typeof attrs.src === 'string' ? pictures.get(attrs.src) : undefined
      const alt = typeof attrs.alt === 'string' ? escapeHtml(plainText(attrs.alt).slice(0, 2000)) : ''
      if (!src) return alt
      imageCount++
      html += ' alt="' + alt + '" src="' + src + '"'
    }
    if (tag === 'td' || tag === 'th') {
      for (const key of ['rowSpan', 'colSpan']) {
        const n = attrs[key]
        if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 256) html += ' ' + key.toLowerCase() + '="' + n + '"'
      }
    }
    if (tag === 'ol' && typeof attrs.start === 'number' && Number.isSafeInteger(attrs.start)) html += ' start="' + attrs.start + '"'
    html += '>'
    if (voids.has(tag)) return html
    return html + node.children.map(child => render(child, depth + 1)).join('') + '</' + tag + '>'
  }
  const html = tree.children.map(node => render(node)).join('')
  return { html, imageCount, preview: preview.trim().slice(0, 200) }
}

export const PRINT_CSP = "default-src 'none'; script-src 'none'; img-src data:; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'"

export function printArticle(title: string, content: string) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}">
<title>${escapeHtml(title)}</title><style>
@page { size: A4; margin: 17mm }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact }
body { margin: 0; background: white; color: #222; font: 11pt/1.8 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; overflow-wrap: anywhere }
article { max-width: none; padding: 0 }
h1,h2,h3,h4,h5,h6 { break-after: avoid; line-height: 1.4 }
img,blockquote,tr,figure { break-inside: avoid }
pre,code { font-family: ui-monospace,Menlo,Consolas,monospace; white-space: pre-wrap; overflow-wrap: anywhere }
table { width: 100%; table-layout: fixed; border-collapse: collapse; overflow-wrap: anywhere }
th,td { border: 1px solid #ccc; padding: 4pt 6pt }
blockquote { margin: 1em 0; padding: .6em 1.2em; background: #f3f3f3 }
img { max-width: 100% !important; max-height: 235mm !important; object-fit: contain }
a { color: #205a92 }
</style></head><body>${content}</body></html>`
}
