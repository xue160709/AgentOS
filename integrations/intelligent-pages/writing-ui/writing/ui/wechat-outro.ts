/** Added only to the cloned DOM used for a WeChat upload. */
export const WECHAT_OUTRO =
  '感谢阅读。如果这篇文章对你有帮助，欢迎收藏或转发。'

export function appendWechatOutro(root: HTMLElement, paragraphStyle: Record<string, string>) {
  const paragraph = root.ownerDocument.createElement('p')
  // Use an ordinary body paragraph, avoiding quote/list/caption typography.
  const bodyParagraph = Array.from(root.children).find(
    (child) => child.tagName === 'P' && child.textContent?.trim(),
  ) as HTMLElement | undefined
  if (bodyParagraph) {
    paragraph.style.cssText = bodyParagraph.style.cssText
  } else {
    Object.assign(paragraph.style, paragraphStyle)
  }
  paragraph.textContent = WECHAT_OUTRO
  root.appendChild(paragraph)
}
