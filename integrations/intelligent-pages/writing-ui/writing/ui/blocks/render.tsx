import { createRoot } from 'react-dom/client'
import GithubSlugger from 'github-slugger'
import { common, createLowlight } from 'lowlight'
import type { ElementContent, RootContent } from 'hast'
import { htmlContent } from './html'
import katex from 'katex'
import { DOMSerializer, type Node } from 'prosemirror-model'
import { Plugin, TextSelection } from 'prosemirror-state'
import {
  Decoration,
  DecorationSet,
  type NodeViewConstructor,
  type MarkViewConstructor,
  type ViewMutationRecord,
} from 'prosemirror-view'
import { RichCodeBlock } from '../Diagram'
import { desktop } from '../client'
import { n, validLink } from './schema'
import { commit } from './commands'

const lowlight = createLowlight(common)
type Token = { from: number; to: number; style: string }
const tokens = new WeakMap<Node, Token[]>()
function syntax(code: Node) {
  if (tokens.has(code)) return tokens.get(code)!
  const lang = code.attrs.lang
  const result: Token[] = []
  if (lang && code.content.size < 100000 && lowlight.registered(lang)) {
    let at = 1
    const walk = (part: RootContent, style = '') => {
      if (part.type === 'text') {
        const end = at + part.value.length
        if (style && at !== end) result.push({ from: at, to: end, style })
        at = end
      } else if (part.type === 'element') {
        const names = part.properties.className
        const childStyle = Array.isArray(names) ? names.join(' ') : style
        part.children.forEach((item) => walk(item, childStyle))
      }
    }
    lowlight.highlight(lang, code.textContent).children.forEach((part) => walk(part))
  }
  tokens.set(code, result)
  return result
}

function decorate(doc: Node) {
  const slugger = new GithubSlugger()
  const parts: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type === n.heading)
      parts.push(Decoration.node(pos, pos + node.nodeSize, { id: 'writing-' + slugger.slug(node.textContent) }))
    if (node.type === n.code_block)
      for (const token of syntax(node))
        parts.push(Decoration.inline(pos + token.from, pos + token.to, { class: token.style }))
    return !node.isTextblock
  })
  return DecorationSet.create(doc, parts)
}

export function documentDecorations() {
  return new Plugin<DecorationSet>({
    state: {
      init: (_, state) => decorate(state.doc),
      apply: (tr, prev) => (tr.docChanged ? decorate(tr.doc) : prev),
    },
    props: {
      decorations(state) {
        const base = this.getState(state)!
        const { $from, empty } = state.selection
        const node = $from.parent
        if (!empty || !(state.selection instanceof TextSelection) || node.content.size || !node.isTextblock)
          return base
        const label =
          node.type === n.heading
            ? node.attrs.level + ' 级标题'
            : node.type === n.code_block
              ? '输入代码'
              : $from.depth === 1
                ? '输入正文，或键入 / 插入块'
                : ''
        if (!label) return base
        return base.add(state.doc, [Decoration.node($from.before(), $from.after(), { 'data-placeholder': label })])
      },
    },
  })
}

function formula(el: HTMLElement, text: string, displayMode: boolean) {
  katex.render(text, el, { displayMode, throwOnError: false, trust: false, maxSize: 50 })
}

// The desktop accessibility bridge tags live links and checkboxes. If PM
// reparses those tags it replaces the node, which makes the host retag it.
// Ignore only the bridge metadata. Text and href mutations still go to PM.
function hostAnnotation(change: ViewMutationRecord) {
  return change.type === 'attributes' && change.attributeName === 'data-mm-dom-id'
}
export const linkView: MarkViewConstructor = (mark) => {
  const { dom } = DOMSerializer.renderSpec(document, mark.type.spec.toDOM!(mark, true))
  return { dom: dom as HTMLElement, ignoreMutation: hostAnnotation }
}

export function nodeViews(
  id: string,
  local: (src: string) => string | undefined,
  edit: (pos: number) => void,
): Record<string, NodeViewConstructor> {
  const image = (node: Node) => {
    const { alt, src, title } = node.attrs
    const dom = document.createElement('span')
    dom.className = 'wr-media'
    dom.contentEditable = 'false'
    dom.dataset.src = src
    const img = document.createElement('img')
    img.alt = alt
    img.referrerPolicy = 'no-referrer'
    if (title) img.title = title
    let live = true
    function fail() {
      if (!live) return
      dom.className = 'wr-image-error'
      dom.textContent = alt || '图片无法读取'
      dom.title = src
      delete dom.dataset.wrPending
    }
    const load = (url: string) => {
      if (!live) return
      delete dom.dataset.wrPending
      img.src = url
    }
    dom.append(img)
    img.onerror = fail
    const data = local(src)
    if (data) load(data)
    else if (/^https?:\/\//i.test(src)) fail()
    else if (/^data:image\/(?:png|gif|jpeg|webp|avif);base64,/i.test(src)) load(src)
    else if (src && validLink(src)) {
      dom.dataset.wrPending = 'true'
      void desktop().image(id, src).then(load, fail)
    } else fail()
    return {
      dom,
      ignoreMutation: () => true,
      destroy: () => {
        live = false
        img.onerror = null
      },
    }
  }
  function renderHtml(dom: HTMLElement, raw: string) {
    const dispose: (() => void)[] = []
    function append(parent: HTMLElement, part: ElementContent) {
      if (part.type === 'text') return parent.append(part.value)
      if (part.type !== 'element') return
      if (part.tagName === 'img') {
        const media = image(n.image.create(part.properties))
        parent.append(media.dom)
        dispose.push(media.destroy)
        return
      }
      const el = document.createElement(part.tagName)
      for (const [name, value] of Object.entries(part.properties)) el.setAttribute(name, String(value))
      if (el instanceof HTMLAnchorElement) el.contentEditable = 'false'
      part.children.forEach((child) => append(el, child))
      parent.append(el)
    }
    dom.classList.add('wr-html')
    htmlContent(raw).forEach((child) => append(dom, child))
    if (!dom.hasChildNodes() && !raw.startsWith('<!--')) dom.textContent = 'HTML · 双击编辑'
    return () => dispose.forEach((fn) => fn())
  }
  return {
    image,
    list_item(node, view, getPos) {
      const dom = document.createElement('li')
      const contentDOM = document.createElement('div')
      contentDOM.className = 'wr-item-content'
      const checked = node.attrs.checked
      if (checked != null) {
        dom.dataset.checked = String(checked)
        const box = document.createElement('input')
        box.type = 'checkbox'
        box.contentEditable = 'false'
        box.setAttribute('aria-label', checked ? '标为未完成' : '标为完成')
        box.setAttribute('data-mm-label', checked ? '标为未完成' : '标为完成')
        box.checked = checked
        box.addEventListener('change', () => {
          const pos = getPos()
          if (pos != null)
            view.dispatch(commit(view.state.tr.setNodeMarkup(pos, undefined, { checked: box.checked })))
        })
        dom.append(box)
      }
      dom.append(contentDOM)
      return {
        dom,
        contentDOM,
        ignoreMutation: hostAnnotation,
        stopEvent: (e) => e.target instanceof HTMLInputElement,
      }
    },
    source(node, _view, getPos) {
      const dom = document.createElement('div')
      dom.className = 'wr-special'
      dom.contentEditable = 'false'
      dom.dataset.kind = node.attrs.kind
      const { raw, kind } = node.attrs
      let dispose: (() => void) | undefined
      if (kind === 'html') {
        dispose = renderHtml(dom, raw)
      } else if (kind === 'mermaid') {
        const root = createRoot(dom)
        root.render(
            <RichCodeBlock
              language="mermaid"
              code={raw
                .split(/\r?\n/)
                .slice(1)
                .join('\n')
                .replace(/\n\s*(?:`{3,}|~{3,})\s*$/, '')}
            />
          ,
        )
        dispose = () => queueMicrotask(() => root.unmount())
      } else if (kind === 'math') {
        formula(dom, raw.replace(/^\${2,}[^\n]*\n/, '').replace(/\n\s*\${2,}\s*$/, ''), true)
      } else {
        const pre = document.createElement('pre')
        pre.textContent = raw
        dom.append(pre)
      }
      dom.title = '双击编辑此块'
      dom.addEventListener('dblclick', (e) => {
        if ((e.target as Element).closest('button')) return
        const pos = getPos()
        if (pos != null) edit(pos)
      })
      return {
        dom,
        ignoreMutation: () => true,
        stopEvent: (e) => !!(e.target as Element)?.closest?.('button,dialog,summary'),
        destroy: dispose,
      }
    },
    inline_source(node, _view, getPos) {
      const { kind, label, href, raw } = node.attrs
      if (kind === 'imageReference' && href) return image(n.image.create({ src: href, alt: label }))
      const dom = document.createElement(kind === 'linkReference' ? 'a' : 'span')
      dom.contentEditable = 'false'
      if (kind === 'html') {
        const destroy = renderHtml(dom, raw)
        dom.title = '双击编辑所在段落'
        dom.ondblclick = () => {
          const pos = getPos()
          if (pos != null) edit(pos)
        }
        return { dom, destroy, ignoreMutation: () => true }
      }
      dom.title = raw
      if (dom instanceof HTMLAnchorElement && href && validLink(href)) dom.setAttribute('href', href)
      if (kind === 'inlineMath') formula(dom, label, false)
      else dom.textContent = label
      return { dom, ignoreMutation: () => true }
    },
  }
}
