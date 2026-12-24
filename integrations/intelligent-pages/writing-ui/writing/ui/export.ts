import { articleStyle } from './blocks/html'
import type { WritingAPI } from '../contract'
import { appendWechatOutro } from './wechat-outro'
import styles from './export-styles.json'

function ensureReady(article: HTMLElement) {
  if (article.querySelector('.wr-render-error, .wr-diagram-error'))
    throw new Error('正文或图表尚未正确排版，请先检查原文。')
  if (article.querySelector('[data-wr-pending], .wr-diagram-loading'))
    throw new Error('图片或图表仍在加载，请稍后重试。')
  if (article.querySelector('.wr-image-error')) throw new Error('有图片无法读取，请检查文章中的图片路径。')
}

async function encodeImage(img: HTMLImageElement, publishing: boolean) {
  if (!img.complete) await img.decode()
  if (!img.naturalWidth) throw new Error('图片未成功加载，请稍后重试。')
  const src = img.src
  if (!/^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(src))
    throw Error('图片必须保存在本地，请先导入远程图片。')
  if (/^data:image\/(?:gif|png|jpeg|webp);/i.test(src) &&
      (!publishing || (img.naturalWidth <= 1280 && src.length < 270000))) return src
  const source = img
  for (const [width, quality] of [
    [1280, 0.86],
    [1080, 0.76],
    [960, 0.68],
    [800, 0.6],
  ]) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.min(source.naturalWidth, publishing ? width : 3000)
    canvas.height = Math.round((source.naturalHeight * canvas.width) / source.naturalWidth)
    const ctx = canvas.getContext('2d')
    if (!ctx || !canvas.height || canvas.height > 32000) break
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    const result = publishing ? canvas.toDataURL('image/jpeg', quality) : canvas.toDataURL('image/png')
    if (result.length > 10 && (!publishing || result.length < 1380000)) return result
  }
  throw new Error('图片尺寸过大，请压缩后重试。')
}

function applyStyle(element: HTMLElement, name: string) {
  if (Object.hasOwn(styles, name)) Object.assign(element.style, styles[name as keyof typeof styles])
}

async function snapshot(element: HTMLElement) {
  const { toPng } = await import('html-to-image')
  const bg = getComputedStyle(element).backgroundColor
  return toPng(element, {
    pixelRatio: 2,
    skipFonts: true,
    width: Math.min(1600, Math.max(element.scrollWidth, element.offsetWidth)),
    height: Math.max(element.scrollHeight, element.offsetHeight),
    backgroundColor:
      bg === 'rgba(0, 0, 0, 0)'
        ? getComputedStyle(document.body).getPropertyValue('--color-token-main-surface-primary')
        : bg,
    style: { margin: '0', maxWidth: 'none', maxHeight: 'none' },
    filter: (node) => !['BUTTON', 'FIGCAPTION'].includes(node.nodeName),
  })
}

// Use MD-Reader's print-independent article style for the clipboard and official accounts.
// Only the clone is simplified. Copying or adding the optional outro never edits the draft.
export async function formattedArticle(
  article: HTMLElement,
  fallbackName: string,
  publishing = false,
  outro = false,
  print = false,
) {
  ensureReady(article)
  const clone = article.cloneNode(true) as HTMLElement
  const title = clone.querySelector('h1')?.textContent?.trim() || fallbackName
  const sourceImages = [...article.querySelectorAll('img')]
  const copies = [...clone.querySelectorAll('img')]
  for (const [i, img] of sourceImages.entries()) copies[i].src = await encodeImage(img, publishing)
  const afterTitle = clone.querySelector('h1')?.nextElementSibling
  const cover =
    afterTitle?.matches('p') && !afterTitle.textContent?.trim() ? afterTitle.querySelector('img')?.src : undefined
  const selector = print ? '.wr-diagram, .katex' : 'pre, blockquote, .wr-diagram, .katex'
  const originals = [...article.querySelectorAll<HTMLElement>(selector)]
  const destinations = [...clone.querySelectorAll<HTMLElement>(selector)]
  for (const [i, original] of originals.entries()) {
    if (!clone.contains(destinations[i])) continue
    if (original.classList.contains('wr-diagram')) {
      const image = destinations[i].querySelector('img')
      if (!image) throw Error('图表仍在渲染，请稍后重试。')
      destinations[i].replaceWith(image)
      continue
    }
    const replacement = document.createElement('img')
    replacement.alt = original.innerText
    replacement.src = await snapshot(original)
    if (publishing && replacement.src.length > 1300000) {
      await replacement.decode()
      replacement.src = await encodeImage(replacement, true)
    }
    destinations[i].replaceWith(replacement)
  }
  clone.querySelectorAll(print ? 'button, input, figcaption' : 'h1, button, input, figcaption').forEach((node) => node.remove())
  clone.querySelectorAll('a').forEach((a) => {
    if (!/^https?:\/\//i.test(a.getAttribute('href') || '')) a.replaceWith(...a.childNodes)
  })
  for (const node of [clone, ...clone.querySelectorAll<HTMLElement>('*')]) {
    const custom = articleStyle(node.getAttribute('style') || '')
    for (const attr of [...node.attributes]) {
      if (!['src', 'alt', 'href', 'colspan', 'rowspan'].includes(attr.name)) node.removeAttribute(attr.name)
    }
    applyStyle(node, node === clone ? 'wrapper' : node.tagName.toLowerCase())
    if (node.tagName === 'MARK') node.style.backgroundColor = '#fef08a'
    if (custom) node.style.cssText += ';' + custom
  }
  if (outro) appendWechatOutro(clone, styles.p)
  const text = [...clone.children]
    .map((item) => item.textContent?.trim())
    .filter(Boolean)
    .join('\n\n')
  return { html: clone.outerHTML, text, title, cover }
}

export async function exportPDF(article: HTMLElement, id: string, name: string, api: WritingAPI) {
  await document.fonts.ready
  const { html, title } = await formattedArticle(article, name, false, false, true)
  return api.pdf(id, { html, title })
}
