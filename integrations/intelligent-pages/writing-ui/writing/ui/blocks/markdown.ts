import type { BlockContent, Definition, PhrasingContent, RootContent, TableCell, Heading } from 'mdast'
import { defaultHandlers, toMarkdown, type Options } from 'mdast-util-to-markdown'
import { gfmToMarkdown } from 'mdast-util-gfm'
import { mathToMarkdown } from 'mdast-util-math'
import { Mark, type Node } from 'prosemirror-model'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { groupHtml, htmlText } from './html'
import { normalizeMarkdown } from '../normalize-markdown'
import { m, n, schema } from './schema'

declare module 'mdast' {
  interface TextData {
    writingHighlight?: boolean
  }
}

const mathOptions = { singleDollarTextMath: false }
const parser = unified().use(remarkParse).use(remarkFrontmatter).use(remarkGfm).use(remarkMath, mathOptions)
const markdownOptions: Options = {
  extensions: [gfmToMarkdown(), mathToMarkdown(mathOptions)],
  bullet: '-',
  rule: '-',
  listItemIndent: 'one',
  fences: true,
  handlers: {
    text(node, parent, state, info) {
      if (!node.data?.writingHighlight) return defaultHandlers.text(node, parent, state, info)
      // A leading == is a highlight delimiter here, not a Setext underline.
      return node.value
        .split('\n')
        .map((line: string) => (line ? '==' + state.safe(line, { ...info, before: '=', after: '=' }) + '==' : ''))
        .join('\n')
    },
  },
}
const markTypes = { strong: m.strong, emphasis: m.em, delete: m.strike }
const newline = /\r\n?|\n/g
const lf = (s: string) => s.replace(newline, '\n')

function inline(
  nodes: PhrasingContent[],
  raw: (node: RootContent) => string,
  refs: Map<string, Definition>,
  marks: readonly Mark[] = [],
): Node[] {
  const parts: Node[] = []
  const text = (value: string, style = marks) => {
    if (value) parts.push(schema.text(lf(value), style))
  }
  for (const child of nodes) {
    switch (child.type) {
      case 'text': {
        let at = 0
        for (const match of child.value.matchAll(/==([^\r\n]+?)==/g)) {
          text(child.value.slice(at, match.index))
          text(match[1], m.highlight.create().addToSet(marks))
          at = match.index! + match[0].length
        }
        text(child.value.slice(at))
        break
      }
      case 'strong':
      case 'emphasis':
      case 'delete':
        parts.push(...inline(child.children, raw, refs, markTypes[child.type].create().addToSet(marks)))
        break
      case 'inlineCode':
        text(child.value, m.code.create().addToSet(marks))
        break
      case 'link':
        parts.push(
          ...inline(
            child.children,
            raw,
            refs,
            m.link.create({ href: child.url, title: child.title ?? null }).addToSet(marks),
          ),
        )
        break
      case 'image':
        parts.push(
          n.image.create({ src: child.url, alt: child.alt ?? '', title: child.title ?? null }, null, marks),
        )
        break
      case 'break':
        parts.push(n.hard_break.create(null, null, marks))
        break
      default: {
        const ref = 'identifier' in child ? refs.get(child.identifier) : undefined
        const label =
          child.type === 'inlineMath'
            ? child.value
            : child.type === 'linkReference'
              ? child.children.map((node) => ('value' in node ? node.value : raw(node))).join('')
              : child.type === 'imageReference'
                ? child.alt
                : raw(child)
        parts.push(
          n.inline_source.create(
            { raw: raw(child), label: label || raw(child), kind: child.type, href: ref?.url ?? null },
            null,
            marks,
          ),
        )
      }
    }
  }
  return parts
}

function reader(source: string) {
  const preview = normalizeMarkdown(source)
  const root = parser.parse(preview.text)
  groupHtml(root, preview.text)
  const refs = new Map<string, Definition>()
  for (const node of root.children) if (node.type === 'definition') refs.set(node.identifier, node)
  const start = (node: RootContent) => preview.originalOffset(node.position!.start.offset!)
  const end = (node: RootContent) => preview.originalOffset(node.position!.end.offset!)
  const raw = (node: RootContent) => source.slice(start(node), end(node))
  function block(node: RootContent, origin: number | null = null): Node {
    const literal = () =>
      n.source.create({ origin, kind: node.type === 'code' ? 'mermaid' : node.type, raw: raw(node) })
    switch (node.type) {
      case 'paragraph':
        return n.paragraph.create({ origin }, inline(node.children, raw, refs))
      case 'heading':
        return n.heading.create({ origin, level: node.depth }, inline(node.children, raw, refs))
      case 'thematicBreak':
        return n.horizontal_rule.create({ origin })
      case 'code':
        return node.lang?.toLowerCase() === 'mermaid'
          ? literal()
          : n.code_block.create(
              { origin, lang: node.lang || '', meta: node.meta ?? null },
              node.value ? schema.text(lf(node.value)) : null,
            )
      case 'blockquote':
        return n.blockquote.create(
          { origin },
          node.children.length ? node.children.map((item) => block(item)) : n.paragraph.create(),
        )
      case 'list': {
        // A list item needs a paragraph for native Enter/Tab behavior. Keep
        // other CommonMark list shapes lossless in a source block.
        if (node.children.some((item) => item.children.length && item.children[0].type !== 'paragraph'))
          return literal()
        return (node.ordered ? n.ordered_list : n.bullet_list).create(
          { origin, order: node.start ?? 1 },
          node.children.map((item) => {
            // GFM treats an empty task as literal brackets. The serializer
            // can also emit a single encoded space as its empty placeholder.
            const empty = /^[-+*]\s+\[([xX ])\](?:\s+&#x20;)?\s*$/.exec(raw(item))
            const checked = empty ? empty[1] !== ' ' : (item.checked ?? null)
            const parts =
              !empty && item.children.length ? item.children.map((part) => block(part)) : n.paragraph.create()
            return n.list_item.create({ checked }, parts)
          }),
        )
      }
      case 'table': {
        const cols = node.children[0].children.length
        if (node.children.some((row) => row.children.length > cols)) return literal()
        return n.table.create(
          { origin },
          node.children.map((row, y) =>
            n.table_row.create(
              null,
              Array.from({ length: cols }, (_, x) =>
                (y ? n.table_cell : n.table_header).create(
                  { align: node.align?.[x] || null },
                  n.paragraph.create(null, inline(row.children[x]?.children ?? [], raw, refs)),
                ),
              ),
            ),
          ),
        )
      }
      default:
        return literal()
    }
  }
  return { nodes: root.children, start, end, block }
}

function children<T>(node: Node, fn: (item: Node, index: number) => T) {
  const items: T[] = []
  node.forEach((item, _offset, i) => items.push(fn(item, i)))
  return items
}

function phrasing(node: Node): PhrasingContent[] {
  // Close only the marks that actually changed. This keeps links intact
  // when individual words inside them are bold or italic.
  const result: PhrasingContent[] = []
  const stack: { mark: Mark; items: PhrasingContent[] }[] = []
  node.forEach((child) => {
    const marks = child.marks.filter((mark) => mark.type !== m.code && mark.type !== m.highlight)
    let common = 0
    while (common < stack.length && common < marks.length && stack[common].mark.eq(marks[common])) common++
    stack.length = common
    let target = common ? stack[common - 1].items : result
    for (const mark of marks.slice(common)) {
      const items: PhrasingContent[] = []
      if (mark.type === m.link)
        target.push({ type: 'link', url: mark.attrs.href, title: mark.attrs.title, children: items })
      else
        target.push({
          type: mark.type === m.strong ? 'strong' : mark.type === m.em ? 'emphasis' : 'delete',
          children: items,
        })
      stack.push({ mark, items })
      target = items
    }
    if (child.type === n.hard_break) target.push({ type: 'break' })
    else if (child.type === n.image)
      target.push({ type: 'image', url: child.attrs.src, alt: child.attrs.alt, title: child.attrs.title })
    else if (child.type === n.inline_source) target.push({ type: 'html', value: child.attrs.raw })
    else if (m.code.isInSet(child.marks)) target.push({ type: 'inlineCode', value: child.textContent })
    else {
      target.push({
        type: 'text',
        value: child.textContent,
        data: { writingHighlight: !!m.highlight.isInSet(child.marks) },
      })
    }
  })
  return result
}

function toBlock(node: Node): BlockContent {
  switch (node.type) {
    case n.paragraph:
      return { type: 'paragraph', children: phrasing(node) }
    case n.heading:
      return { type: 'heading', depth: node.attrs.level as Heading['depth'], children: phrasing(node) }
    case n.blockquote:
      return { type: 'blockquote', children: children(node, toBlock) }
    case n.code_block:
      return { type: 'code', lang: node.attrs.lang || null, meta: node.attrs.meta, value: node.textContent }
    case n.horizontal_rule:
      return { type: 'thematicBreak' }
    case n.bullet_list:
    case n.ordered_list:
      return {
        type: 'list',
        ordered: node.type === n.ordered_list,
        start: node.attrs.order,
        spread: false,
        children: children(node, (item) => ({
          type: 'listItem',
          checked: item.attrs.checked,
          spread: false,
          children: children(item, toBlock),
        })),
      }
    case n.table:
      return {
        type: 'table',
        align: children(node.firstChild!, (cell) => cell.attrs.align),
        children: children(node, (row) => ({
          type: 'tableRow',
          children: children<TableCell>(row, (cell) => ({
            type: 'tableCell',
            children: phrasing(cell.firstChild!),
          })),
        })),
      }
    case n.source:
      return { type: 'html', value: node.attrs.raw }
    default:
      throw new Error('这个块无法保存为 Markdown。')
  }
}

export function blockMarkdown(node: Node) {
  if (node.type === n.source) return node.attrs.raw as string
  return toMarkdown(toBlock(node), markdownOptions).replace(/\n$/, '')
}

export function pastedBlocks(source: string) {
  const input = reader(source)
  return input.nodes.map((node) => input.block(node))
}

// Count the displayed text, not Markdown delimiters, image paths, hidden
// metadata or link destinations. Only edited subtrees need to be recounted.
const wordCounts = new WeakMap<Node, number>()
export function countWords(node: Node): number {
  const cached = wordCounts.get(node)
  if (cached !== undefined) return cached
  let count = 0
  if (node.isTextblock || node.attrs.kind === 'html') {
    const text =
      node.attrs.kind === 'html'
        ? htmlText(node.attrs.raw)
        : node.textBetween(0, node.content.size, ' ', (atom) => {
            if (atom.attrs.kind === 'html') return htmlText(atom.attrs.raw)
            return atom.attrs.kind === 'linkReference' ? atom.attrs.label : ' '
          })
    count = text.match(/\p{Unified_Ideograph}|[\p{Script=Latin}\p{Number}_]+/gu)?.length ?? 0
  } else node.forEach((child) => (count += countWords(child)))
  wordCounts.set(node, count)
  return count
}

// Track the original bytes, including whitespace between blocks, separately
// from editable content. A one-word correction should not reformat a file.
// The WeakMap also keeps serialization of an unchanged paragraph O(1).
export function openMarkdown(source: string) {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = source.slice(bom.length)
  const eol = body.match(newline)?.[0] || '\n'
  const input = reader(body)
  const metadata = input.nodes[0]?.type === 'yaml' ? input.nodes.shift() : undefined
  const cache = new WeakMap<Node, string>()
  // Report generators put machine-readable comments between paragraphs.
  // Treat them like frontmatter: invisible in the editor and not selectable
  // or removable by Backspace. Keep each at its original boundary if possible.
  const nodes = input.nodes.filter((node) => node.type !== 'html' || !/^\s*<!--[\s\S]*?-->\s*$/.test(node.value))
  const originals = nodes.map((node, i) => {
    const block = input.block(node, i)
    const start = input.start(node)
    const end = input.end(node)
    const raw = body.slice(start, end)
    cache.set(block, raw)
    return { block, raw, start, end }
  })
  const prefix = bom + body.slice(0, originals[0]?.start ?? body.length)
  const suffix = originals.length ? body.slice(originals[originals.length - 1].end) : ''
  const comments = new Map<number, string>()
  for (let i = 1; i < originals.length; i++) {
    const gap = body.slice(originals[i - 1].end, originals[i].start)
    if (gap.includes('<!--')) comments.set(i, gap)
  }
  const blocks = originals.map((item) => item.block)
  if (!blocks.length) blocks.push(n.paragraph.create())
  const doc = n.doc.create(null, blocks)
  function serialize(next: Node) {
    if (next.eq(doc)) return source
    let text = prefix
    if (!originals.length && (metadata || body.trim()) && !text.endsWith(eol + eol))
      text += text.endsWith(eol) ? eol : eol + eol
    const remaining = new Map(comments)
    let previous: Node | undefined
    next.forEach((node, _offset, index) => {
      if (node.attrs.trailing && !node.content.size && index === next.childCount - 1) return
      const original = originals[node.attrs.origin]
      const annotation = remaining.get(node.attrs.origin)
      if (annotation) {
        text += annotation
        remaining.delete(node.attrs.origin)
      } else if (previous) {
        const left = originals[previous.attrs.origin]
        const gap =
          left && original && !comments.has(node.attrs.origin) && node.attrs.origin === previous.attrs.origin + 1
            ? body.slice(left.end, original.start)
            : undefined
        const keep =
          gap !== undefined &&
          (/\n\s*\n/.test(gap) ||
            (previous.type === left.block.type &&
              node.type === original.block.type &&
              !(node.type === n.paragraph && previous.type === n.paragraph)))
        text += keep ? gap : eol + eol
      }
      let raw = cache.get(node)
      if (raw === undefined) {
        raw = original?.block.eq(node) ? original.raw : blockMarkdown(node).replace(newline, eol)
        cache.set(node, raw)
      }
      text += raw
      previous = node
    })
    return text + [...remaining.values()].join('') + suffix
  }
  return { doc, serialize }
}
