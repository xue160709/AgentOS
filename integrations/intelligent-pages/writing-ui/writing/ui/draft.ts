import type { Use } from '../../agentos/ui/links/types'
import type { Article, Attachment } from '../contract'

export type Draft = { base: Article; text: string; images: Attachment[]; insertions?: Use[] }
export const dirty = (draft: Draft) => draft.text !== draft.base.text || draft.images.length > 0

export async function attachment(file: File): Promise<Attachment> {
  const ext = (
    { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' } as Record<string, string>
  )[file.type]
  if (!ext || !file.size || file.size > 24 * 1024 * 1024)
    throw new Error('请粘贴不超过 24 MB 的 PNG、JPEG、GIF 或 WebP 图片。')
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('未能读取剪贴板中的图片。'))
    reader.readAsDataURL(file)
  })
  return { name: 'image-' + crypto.randomUUID() + '.' + ext, data }
}
