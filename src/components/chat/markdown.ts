/**
 * Markdown → HTML（同步）并经 DOMPurify 消毒。
 * Sync Markdown rendering with DOMPurify sanitization for assistant bubbles.
 */

import { mediaParts, workspaceMedia } from '../../workspace-media'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'

marked.setOptions({
  breaks: true,
  gfm: true,
})

marked.use(
  markedKatex({
    throwOnError: false,
  }),
)

/**
 * KaTeX 样式表按需注入：大多数会话没有公式，不必让首屏为它付费。
 * KaTeX's stylesheet is only needed once math actually renders, so it loads on
 * demand instead of shipping in the first-paint CSS.
 */
let katexStylesRequested = false

function ensureKatexStyles(html: string): void {
  if (katexStylesRequested || !html.includes('katex')) return
  katexStylesRequested = true
  void import('katex/dist/katex.min.css').catch(() => {
    // A failed stylesheet must not break rendering; retry on the next math block.
    katexStylesRequested = false
  })
}

/** 渲染助手 Markdown 为安全 HTML / Render assistant markdown into sanitized HTML */
export function renderMarkdown(markdown: string, chat = false): string {
  const html = marked.parse(markdown, {
    async: false,
    walkTokens(token) {
      if (chat && token.type === 'link' && /^file:\/\/\//i.test(token.href) && workspaceMedia(token.href)) {
        token.href = new URL(token.href).pathname
      }
    },
  }) as string
  ensureKatexStyles(html)
  const clean = DOMPurify.sanitize(html, {
    ADD_ATTR: ['target', 'rel', 'display', 'encoding', 'xmlns'],
    FORBID_ATTR: ['autoplay'],
    USE_PROFILES: { html: true, mathMl: true },
  })
  if (!chat || !/\.(pdf|html?|mp[34]|m4[av]|webm|og[gv]|mov|wav|opus|flac|aac)\b/i.test(markdown)) return clean
  const template = document.createElement('template')
  template.innerHTML = clean
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  const nodes: Node[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode)
  for (const node of nodes) {
    if (node.parentElement?.closest('a,pre,button,textarea,math,.katex')) continue
    const parts = mediaParts(node.textContent ?? '')
    if (!parts.some((part) => part.source)) continue
    const fragment = document.createDocumentFragment()
    for (const part of parts) {
      if (!part.source) {
        fragment.append(part.text)
        continue
      }
      const link = document.createElement('a')
      link.href = '#'
      link.dataset.media = part.source
      link.textContent = part.text
      fragment.append(link)
    }
    node.parentNode?.replaceChild(fragment, node)
  }
  return template.innerHTML
}

export type RenderedMarkdownSegment =
  | {
      type: 'html'
      html: string
    }
  | {
      type: 'code'
      code: string
      language: string
    }

type MarkdownToken = {
  type: string
  raw?: string
  text?: string
  lang?: string
}

/** Split fenced code from Markdown so React controls copy and diagram actions. */
export function renderMarkdownSegments(markdown: string): RenderedMarkdownSegment[] {
  const tokens = marked.lexer(markdown) as MarkdownToken[]
  const segments: RenderedMarkdownSegment[] = []
  let pendingMarkdown = ''

  const flushMarkdown = () => {
    if (!pendingMarkdown.trim()) {
      pendingMarkdown = ''
      return
    }
    const html = renderMarkdown(pendingMarkdown, true)
    if (html.trim()) segments.push({ type: 'html', html })
    pendingMarkdown = ''
  }

  for (const token of tokens) {
    if (token.type === 'code') {
      flushMarkdown()
      segments.push({
        type: 'code',
        code: token.text ?? '',
        language: token.lang?.trim() ?? '',
      })
      continue
    }
    pendingMarkdown += token.raw ?? ''
  }

  flushMarkdown()
  return segments
}

/** 纯文本注入前的 HTML 转义 / Escape text before injecting into HTML contexts */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}
