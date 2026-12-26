import type { MouseEvent } from 'react'
import type { LibraryTarget } from '../../library-contract'

// 模型生成的引用只能指定资料 ID、版本和原文位置，不能提供本地路径或外部地址。
export function libraryCitation(href: string | null): LibraryTarget | undefined {
  const match = href?.match(/^#agentos-library\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/(?:image|p([1-9]\d{0,8})|L([1-9]\d{0,8})(?:-([1-9]\d{0,8}))?)$/)
  if (!match) return
  const [, documentId, revision, page, line, endLine] = match
  if (!page && !line) return { documentId, revision }
  if (page) return { documentId, revision, page: Number(page) }
  if (!endLine) return { documentId, revision, line: Number(line) }
  if (Number(endLine) < Number(line)) return
  return { documentId, revision, line: Number(line), endLine: Number(endLine) }
}

// 活动行只接受宿主的一行式来源。文件名作为文本展示，不渲染 HTML 或通用 Markdown。
export function librarySourceLine(line: string) {
  const match = line.match(/^\[([^\[\]\r\n]+)\]\((#agentos-library\/[^()\s]+)\)$/)
  if (match && libraryCitation(match[2])) return { title: match[1], href: match[2] }
}

export function onLibraryCitationClick(event: MouseEvent<HTMLElement>) {
  const link = (event.target as Element).closest?.('a[href]')
  const target = link && libraryCitation(link.getAttribute('href'))
  if (!target || event.defaultPrevented) return
  event.preventDefault()
  event.stopPropagation()
  if (event.isTrusted && event.button === 0 && window.desktop) {
    window.dispatchEvent(new CustomEvent('agentos:open-library', { detail: target }))
  }
}
