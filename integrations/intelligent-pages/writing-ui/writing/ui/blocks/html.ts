import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'
import type { ElementContent, Properties } from 'hast'
import type { Root, RootContent } from 'mdast'
import { validLink } from './schema'

const tags = new Set(
  'p div section article aside span h1 h2 h3 h4 h5 h6 br hr b strong i em u del s sub sup small mark kbd code pre blockquote cite q abbr details summary figure figcaption ul ol li dl dt dd table thead tbody tfoot tr th td caption a img ruby rt rp'.split(
    ' ',
  ),
)
const voidTags = new Set(['br', 'hr', 'img'])
const blocked = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'template',
  'noscript',
  'form',
  'head',
])

export function articleStyle(value: string) {
  return value
    .split(';')
    .map((s) => s.trim())
    .filter(
      (s) =>
        /^(?:color|background-color)\s*:\s*(?:#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,% ]+\))$/i.test(s) ||
        /^(?:font-weight|font-style|text-align|text-decoration)\s*:\s*(?:[1-9]00|bold|italic|normal|left|center|right|underline|line-through)$/i.test(
          s,
        ),
    )
    .join(';')
}

export function htmlText(raw: string) {
  function text(node: ElementContent): string {
    if (node.type === 'text') return node.value
    if (node.type !== 'element') return ''
    return node.tagName === 'br' ? ' ' : node.children.map(text).join('')
  }
  return htmlContent(raw).map(text).join(' ')
}

// Parse in an inert fragment. Rebuild only article content, never application
// classes, executable attributes, forms, remote styles or embedded documents.
export function htmlContent(raw: string): ElementContent[] {
  function clean(node: ReturnType<typeof fromHtmlIsomorphic>['children'][number]): ElementContent[] {
    if (node.type === 'text') return [{ type: 'text', value: node.value }]
    if (node.type !== 'element' || blocked.has(node.tagName)) return []
    const tagName = node.tagName
    const children = node.children.flatMap(clean)
    if (!tags.has(tagName)) return children
    const properties: Properties = {}
    const attrs = node.properties
    if (tagName === 'a' && typeof attrs.href === 'string' && validLink(attrs.href)) properties.href = attrs.href
    if (tagName === 'img') {
      if (typeof attrs.src !== 'string' || !validLink(attrs.src)) return []
      properties.src = attrs.src
      properties.alt = String(attrs.alt ?? '')
    }
    if (typeof attrs.title === 'string') properties.title = attrs.title
    if (tagName === 'details' && attrs.open) properties.open = true
    if (tagName === 'td' || tagName === 'th')
      for (const key of ['colSpan', 'rowSpan']) {
        const value = Number(attrs[key])
        if (Number.isInteger(value) && value > 0 && value <= 100) properties[key] = value
      }
    if (typeof attrs.style === 'string') {
      const style = articleStyle(attrs.style)
      if (style) properties.style = style
    }
    return [{ type: 'element', tagName, properties, children }]
  }
  return fromHtmlIsomorphic(raw, { fragment: true }).children.flatMap(clean)
}

// Remark splits inline tags from their content. Keep each matched fragment
// together so an adjacent edit cannot drop its opening or closing tag.
export function groupHtml(root: Root, source: string, output = false) {
  function visit(parent: Root | RootContent) {
    if (!('children' in parent)) return
    const nodes: RootContent[] = parent.children
    const inline = ['paragraph', 'heading', 'tableCell', 'strong', 'emphasis', 'delete', 'link'].includes(
      parent.type,
    )
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      if (node.type !== 'html') {
        visit(node)
        continue
      }
      const name = /^<([a-z][\w-]*)\b[^>]*>$/i.exec(node.value)?.[1].toLowerCase()
      if (inline && name && !voidTags.has(name) && !node.value.endsWith('/>') && node.position) {
        let depth = 1
        for (let j = i + 1; j < nodes.length; j++) {
          const end = nodes[j]
          if (end.type !== 'html' || !end.position) continue
          if (/^<([a-z][\w-]*)\b/i.exec(end.value)?.[1].toLowerCase() === name) depth++
          if (end.value.toLowerCase() === '</' + name + '>' && --depth === 0) {
            node.position.end = end.position.end
            node.value = source.slice(node.position.start.offset, node.position.end.offset)
            nodes.splice(i + 1, j - i)
            break
          }
        }
      }
      if (output && !node.value.startsWith('<!--')) {
        node.data = { hName: inline ? 'span' : 'div', hChildren: htmlContent(node.value) }
      }
    }
  }
  if (source.includes('<')) visit(root)
}

export function articleHtml() {
  return (root: Root, file: { value: unknown }) => groupHtml(root, String(file.value), true)
}
