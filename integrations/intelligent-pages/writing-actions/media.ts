import { createHash } from 'node:crypto'
import { ActionError } from './config'

export const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
export const MAX_UPLOAD = 24 * 1024 * 1024

export function imageFormat(data: Buffer) {
  if (!data.length || data.length > 10 * 1024 * 1024) throw new ActionError('图片为空或超过 10 MB。')
  if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg'
  if (/^GIF8[79]a/.test(data.subarray(0, 6).toString('ascii'))) return 'gif'
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'webp'
  throw new ActionError('仅支持 PNG、JPEG、GIF 或 WebP 图片，请检查文章中的图片。')
}
export function imageData(source: string, name: string) {
  if (source.length > 14 * 1024 * 1024) throw new ActionError('图片超过 10 MB。')
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(source)
  if (!match) throw new ActionError('请等待图片载入并转换完成，仅支持已嵌入的图片和微信图片链接。')
  const data = Buffer.from(match[2], 'base64')
  const format = imageFormat(data)
  if (match[1] !== format || data.toString('base64') !== match[2]) throw new ActionError('图片格式或编码有误。')
  return { data, filename: name + '.' + (format === 'jpeg' ? 'jpg' : format), contentType: 'image/' + format }
}
export type ImageData = ReturnType<typeof imageData>
export const describeImage = ({ data, filename }: ImageData) => filename + ' · ' + data.length + ' 字节 · SHA-256 ' + digest(data).slice(0, 16)
