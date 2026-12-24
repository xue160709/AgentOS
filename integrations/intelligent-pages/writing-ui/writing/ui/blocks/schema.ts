import { Schema, type MarkSpec, type NodeSpec } from 'prosemirror-model'
import { bulletList, listItem, orderedList } from 'prosemirror-schema-list'
import { tableNodes } from 'prosemirror-tables'
import { parseRecordLink } from '../../../agentos/reader-link'

// Preserve the destination in the document, even when it is unsafe to open.
// Only the desktop bridge may resolve a relative path.
export function validLink(value: string) {
  if (!value || value !== value.trim() || /[\x00-\x1f\x7f]/.test(value) || /^[\\/]{2}/.test(value)) return false
  if (parseRecordLink(value)) return true
  if (!/^[a-z][\w+.-]*:/i.test(value)) return true
  if (!/^https?:\/\//i.test(value)) return false
  try {
    return Boolean(new URL(value).hostname)
  } catch {
    return false
  }
}

const origin = { default: null }
const optional = { default: null }
const tables = tableNodes({
  tableGroup: 'block',
  cellContent: 'paragraph',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (el) => el.getAttribute('align'),
      setDOMAttr(value, attrs) {
        if (value) attrs.align = value
      },
    },
  },
})

function block(spec: NodeSpec): NodeSpec {
  return { group: 'block', ...spec, attrs: { origin, ...spec.attrs } }
}
function mark(tag: string, ...alternatives: string[]): MarkSpec {
  return { parseDOM: [tag, ...alternatives].map((tag) => ({ tag })), toDOM: () => [tag, 0] }
}

// A single editable tree is important for IME input, native selections that
// cross blocks, and undo transactions that also cover reordering.
export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: block({
      content: 'inline*',
      attrs: { trailing: { default: false } },
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    }),
    heading: block({
      content: 'inline*',
      defining: true,
      attrs: { level: { default: 1 } },
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: 'h' + level, attrs: { level } })),
      toDOM: (node) => ['h' + node.attrs.level, 0],
    }),
    blockquote: block({
      content: 'block+',
      defining: true,
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: () => ['blockquote', 0],
    }),
    horizontal_rule: block({ parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] }),
    code_block: block({
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      attrs: { lang: { default: '' }, meta: optional },
      parseDOM: [
        {
          tag: 'pre',
          preserveWhitespace: 'full',
          getAttrs: (el) => ({
            lang:
              el.getAttribute('data-language') ||
              el.querySelector('code')?.className.match(/language-([\w.+#-]+)/)?.[1] ||
              '',
          }),
        },
      ],
      toDOM: (node) => ['pre', { 'data-language': node.attrs.lang, spellcheck: 'false' }, ['code', 0]],
    }),
    bullet_list: block({ ...bulletList, content: 'list_item+' }),
    ordered_list: block({ ...orderedList, content: 'list_item+' }),
    list_item: {
      ...listItem,
      content: 'paragraph block*',
      attrs: { checked: optional },
      parseDOM: [
        {
          tag: 'li',
          getAttrs: (el) => ({
            checked: el.hasAttribute('data-checked')
              ? el.getAttribute('data-checked') === 'true'
              : (el.querySelector<HTMLInputElement>(':scope > input[type=checkbox]')?.checked ?? null),
          }),
        },
      ],
      toDOM: (node) => ['li', node.attrs.checked == null ? {} : { 'data-checked': String(node.attrs.checked) }, 0],
    },
    ...tables,
    table: block({ ...tables.table, toDOM: () => ['div', { class: 'wr-table' }, ['table', ['tbody', 0]]] }),
    // Keep non-prose syntax self-contained. It can be edited via the block
    // menu without interpreting HTML, running MDX or flattening it to text.
    source: block({
      atom: true,
      attrs: { raw: { default: '' }, kind: { default: 'markdown' } },
      toDOM: (node) => ['pre', { 'data-writing-source': node.attrs.kind }, node.attrs.raw],
      parseDOM: [
        {
          tag: 'pre[data-writing-source]',
          priority: 80,
          getAttrs: (el) => ({ raw: el.textContent, kind: el.getAttribute('data-writing-source') }),
        },
      ],
    }),
    text: { group: 'inline' },
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      parseDOM: [{ tag: 'br' }],
      toDOM: () => ['br'],
    },
    image: {
      inline: true,
      group: 'inline',
      draggable: true,
      attrs: { src: {}, alt: { default: '' }, title: optional },
      parseDOM: [
        {
          tag: 'img[src]',
          getAttrs: (el) => ({
            src: el.getAttribute('src'),
            alt: el.getAttribute('alt') || '',
            title: el.getAttribute('title'),
          }),
        },
      ],
      toDOM: (node) => [
        'img',
        { src: node.attrs.src, alt: node.attrs.alt, title: node.attrs.title, referrerpolicy: 'no-referrer' },
      ],
    },
    inline_source: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { raw: {}, label: {}, kind: {}, href: optional },
      toDOM: (node) => [
        'span',
        { 'data-writing-syntax': node.attrs.kind, 'data-raw': node.attrs.raw, 'data-href': node.attrs.href },
        node.attrs.label,
      ],
      parseDOM: [
        {
          tag: 'span[data-writing-syntax]',
          getAttrs: (el) => ({
            raw: el.getAttribute('data-raw'),
            label: el.textContent,
            kind: el.getAttribute('data-writing-syntax'),
            href: el.getAttribute('data-href'),
          }),
        },
      ],
    },
  },
  marks: {
    link: {
      attrs: { href: {}, title: optional },
      inclusive: false,
      parseDOM: [
        { tag: 'a[href]', getAttrs: (el) => ({ href: el.getAttribute('href'), title: el.getAttribute('title') }) },
      ],
      toDOM: ({ attrs: { href, title } }) => [
        'a',
        { href: validLink(href) ? href : undefined, title: title || href, 'data-mm-label': title || href },
        0,
      ],
    },
    strong: {
      ...mark('strong', 'b'),
      parseDOM: [
        { tag: 'strong' },
        { tag: 'b', getAttrs: (el) => (el.style.fontWeight === 'normal' ? false : null) },
        { style: 'font-weight', getAttrs: (weight) => (/^(bold(er)?|[5-9]\d\d)$/.test(weight) ? null : false) },
      ],
    },
    em: mark('em', 'i'),
    strike: mark('del', 's', 'strike'),
    highlight: mark('mark'),
    code: { ...mark('code'), code: true, excludes: 'highlight' },
  },
})
export const { nodes: n, marks: m } = schema
export const isList = (name: string) => name === 'bullet_list' || name === 'ordered_list'
