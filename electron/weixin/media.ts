import { createHash, randomBytes } from 'node:crypto'
import { basename } from 'node:path'
import { aesEcbPaddedSize, decryptAesEcb, encryptAesEcb } from './tencent/aes-ecb'
import { buildCdnDownloadUrl, buildCdnUploadUrl } from './tencent/cdn-url'
import { getMimeFromFilename } from './tencent/mime'
import { getUploadUrl, type WeixinApiOptions } from './tencent/api'
import { MessageItemType as Kind, UploadMediaType, type CDNMedia, type MessageItem } from './tencent/types'

const cdnBaseUrl = 'https://novac2c.cdn.weixin.qq.com/c2c'
export const maxBytes = 100 * 1024 * 1024
export type Attachment = { name: string; media: CDNMedia; hex?: string; plain?: boolean }
export type SelectedFile = { name: string; bytes: Buffer }

function cdn(url: string) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.weixin.qq.com') ||
      parsed.port || parsed.username || parsed.password) throw Error('cdn')
  return parsed.toString()
}

export async function upload(file: SelectedFile, owner: string, opts: WeixinApiOptions): Promise<MessageItem> {
  const { name, bytes } = file
  if (!bytes.length || bytes.length > maxBytes) throw Error('size')
  const mime = getMimeFromFilename(name)
  const kind = mime.startsWith('image/') ? UploadMediaType.IMAGE :
    mime.startsWith('video/') ? UploadMediaType.VIDEO : UploadMediaType.FILE
  const key = randomBytes(16)
  const filekey = randomBytes(16).toString('hex')
  const filesize = aesEcbPaddedSize(bytes.length)
  const result = await getUploadUrl({ ...opts, filekey, media_type: kind, to_user_id: owner,
    rawsize: bytes.length, rawfilemd5: createHash('md5').update(bytes).digest('hex'),
    filesize, no_need_thumb: true, aeskey: key.toString('hex') })
  if (!result.upload_full_url && !result.upload_param) throw Error('upload')
  const url = result.upload_full_url || buildCdnUploadUrl({ cdnBaseUrl, filekey, uploadParam: result.upload_param! })
  opts.abortSignal?.throwIfAborted()
  const res = await fetch(cdn(url), {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/octet-stream' },
    signal: deadline(opts.abortSignal), body: new Uint8Array(encryptAesEcb(bytes, key)),
  })
  const param = res.headers.get('x-encrypted-param')
  await res.body?.cancel()
  if (!res.ok || !param) throw Error('upload')
  const media = { encrypt_query_param: param, aes_key: Buffer.from(key.toString('hex')).toString('base64'), encrypt_type: 1 }
  if (kind === UploadMediaType.IMAGE) return { type: Kind.IMAGE, image_item: { media, mid_size: filesize } }
  if (kind === UploadMediaType.VIDEO) return { type: Kind.VIDEO, video_item: { media, video_size: filesize } }
  return { type: Kind.FILE, file_item: { media, file_name: name, len: String(bytes.length) } }
}

function deadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(180000)
  return signal ? AbortSignal.any([timeout, signal]) : timeout
}

export function attachment(item: MessageItem): Attachment | undefined {
  const image = item.image_item
  if (image?.media) return { name: 'image.jpg', media: image.media, hex: image.aeskey, plain: true }
  if (item.video_item?.media) return { name: 'video.mp4', media: item.video_item.media }
  if (item.voice_item?.media) {
    const ext = item.voice_item.encode_type === 7 ? 'mp3' : 'silk'
    return { name: 'voice.' + ext, media: item.voice_item.media }
  }
  if (item.file_item?.media) {
    const name = basename(item.file_item.file_name || '').replace(/[\\/:\x00-\x1f\u202a-\u202e]/g, '_').replace(/^\.+/, '')
    return { name: name || 'attachment.bin', media: item.file_item.media }
  }
}

export async function download({ media, hex, plain }: Attachment, signal: AbortSignal) {
  if (!media.full_url && !media.encrypt_query_param) throw Error('missing')
  const url = media.full_url || buildCdnDownloadUrl(media.encrypt_query_param!, cdnBaseUrl)
  const res = await fetch(cdn(url), { signal: deadline(signal), redirect: 'error' })
  if (!res.ok || !res.body) throw Error('download')
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes + 16) throw Error('size')
      parts.push(value)
    }
  } finally { await reader.cancel() }
  signal.throwIfAborted()
  const bytes = Buffer.concat(parts)
  if (!hex && !media.aes_key && plain && size <= maxBytes) return bytes
  let key = hex ? Buffer.from(hex, 'hex') : Buffer.from(media.aes_key ?? '', 'base64')
  if (key.length === 32 && /^[0-9a-f]{32}$/i.test(key.toString())) key = Buffer.from(key.toString(), 'hex')
  if (key.length !== 16) throw Error('key')
  const data = decryptAesEcb(bytes, key)
  if (data.length > maxBytes) throw Error('size')
  return data
}

// Weixin image items carry no original filename. Use the downloaded bytes only to choose the save dialog extension.
export function imageName(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image.png'
  if (bytes.toString('ascii', 0, 3) === 'GIF') return 'image.gif'
  if (bytes.toString('ascii', 0, 2) === 'BM') return 'image.bmp'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image.webp'
  return 'image.jpg'
}
