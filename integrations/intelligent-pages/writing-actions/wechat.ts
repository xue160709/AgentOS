// Adapted from IntelligentOS-APP writing/main/wechat*.ts (MIT, see LICENSE).
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import { ActionError, controls, record, type WechatAccount } from './config'
import { describeImage, digest, imageData, MAX_UPLOAD, type ImageData } from './media'
import type { Request } from './transport'

const compress = promisify(gzip)
const tags = new Set(('article section aside header footer main figure div span p b i u s strong em blockquote code pre kbd br hr ' +
  'sub sup a img mark del h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tr td th tfoot caption dl dt dd ' +
  'math mrow mn mi mo mtext mfrac msqrt mroot msub msup msubsup mover munder munderover mspace mtable mtr mtd semantics annotation mstyle').split(' '))
const CDN = /^https:\/\/mmbiz\.qpic\.cn\/[^\s"<>\\]+$/

function wxTitle(input: string) {
  const bytes = Buffer.from(input.replace(/["“”]/g, '').trim())
  let end = Math.min(64, bytes.length)
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--
  return bytes.subarray(0, end).toString()
}

/** No network, file reads, or browser APIs during preparation. The dialog describes the exact snapshot. */
export function prepareDraft(input: unknown, accounts: WechatAccount[]) {
  if (!record(input) || typeof input.account !== 'string' || typeof input.outro !== 'boolean' ||
    typeof input.title !== 'string' || !input.title.trim() || input.title.length > 500 || /[\r\n]/.test(input.title) ||
    controls.test(input.title) || typeof input.html !== 'string' || !input.html.trim() || input.html.length > 48 * 1024 * 1024 ||
    (input.cover !== undefined && typeof input.cover !== 'string')) throw new ActionError('请检查公众号、标题和导出的文章内容。')
  const account = accounts.find(a => a.id === input.account)
  if (!account) throw new ActionError('请先在宿主配置并选择公众号。')
  const title = wxTitle(input.title)
  if (!title) throw new ActionError('请输入有效的文章标题。')
  const cover = input.cover ? imageData(input.cover, 'cover') : undefined
  if (!cover && 'appId' in account && !account.thumbMediaId) throw new ActionError('请在主标题下提供封面图片，或配置默认封面素材。')
  const doc = parseFragment(input.html)
  const previews: string[] = []
  const files = new Map<string, ImageData>()
  const sources: { name: string; value: string }[] = []
  let bytes = cover?.data.length ?? 0
  let nodes = 0
  function visit(node: DefaultTreeAdapterTypes.ChildNode, depth: number) {
    if (++nodes > 30000 || depth > 80) throw new ActionError('文章结构过于复杂，请分篇处理。')
    if ('value' in node) {
      if (controls.test(node.value)) throw new ActionError('正文包含不支持的控制字符。')
      previews.push(node.value)
      return
    }
    if (!('tagName' in node) || !tags.has(node.tagName)) throw new ActionError('正文含有不支持的 HTML 元素。')
    if (node.tagName === 'img' && !node.attrs.some(attr => attr.name === 'src')) throw new ActionError('有图片尚未载入。')
    for (const attr of node.attrs) {
      const { name, value } = attr
      if (attr.namespace || controls.test(value)) throw new ActionError('请检查正文属性。')
      if (name === 'style' && value.length <= 4096 && !/url\s*\(|expression\(|behavior:|@|\\|\/\*|image-set\s*\(/i.test(value)) continue
      if (name === 'alt' && node.tagName === 'img') { previews.push('[' + value + ']'); continue }
      if (['rowspan', 'colspan'].includes(name) && /^\d{1,4}$/.test(value)) continue
      if (name === 'href' && node.tagName === 'a' && /^https?:\/\//i.test(value)) {
        const url = new URL(value)
        if (url.username || url.password) throw new ActionError('文章链接不能包含凭据。')
        previews.push('[' + url.href + ']')
        continue
      }
      if (name !== 'src' || node.tagName !== 'img') throw new ActionError('正文包含不支持的 HTML 属性。')
      if (CDN.test(value)) {
        previews.push('[微信图片 ' + value + ']')
        continue
      }
      let file = files.get(value)
      if (!file) {
        file = imageData(value, 'body-' + files.size)
        bytes += file.data.length
        if (files.size >= 64 || bytes > MAX_UPLOAD) throw new ActionError('图片超过 64 张或合计超过 24 MB。')
        files.set(value, file)
      }
      previews.push('[' + file.filename + ']')
      sources.push(attr)
    }
    for (const child of node.childNodes) visit(child, depth + 1)
    if (/^(p|h\d|li|tr|div|section|br)$/.test(node.tagName)) previews.push('\n')
  }
  for (const node of doc.childNodes) visit(node, 0)
  const preview = previews.join('').trim()
  if (!preview || preview.length > 64000) throw new ActionError('正文为空或超过可完整确认的 64,000 字，请检查文章。')
  const destination = 'serviceUrl' in account ? account.serviceUrl : 'https://api.weixin.qq.com · AppID ' + account.appId
  const detail = [
    '仅创建公众号草稿，不群发。图片会随正文上传。' +
      (cover && 'appId' in account ? '封面将保存到公众号永久素材库。' : ''),
    account.name + '（' + account.id + '） · ' + destination,
    '标题 ' + title + ' · ' + (input.outro ? '已选附加文末语' : '未选文末语'),
    cover ? '封面 ' + describeImage(cover) : ('appId' in account ? '使用已配置的默认封面' : '使用服务默认封面'),
    ...[...files.values()].map(describeImage),
    '', preview,
  ].join('\n')
  const key = digest(JSON.stringify([account.id, title, input.outro, cover && digest(cover.data), digest(input.html)]))
  function html(replacements: Map<string, string>) {
    for (const source of sources) {
      const next = replacements.get(source.value)
      if (!next) throw new ActionError('正文图片未成功上传。')
      source.value = next
    }
    return serialize(doc)
  }
  return { account, title, files, cover, detail, key, html }
}

const pack = ({ data, filename, contentType }: ImageData) => ({ filename, contentType, dataBase64: data.toString('base64') })
function mediaId(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_=-]{1,512}$/.test(value)) throw new ActionError('未收到有效草稿或图片 ID，请核对公众号后台。')
  return value
}

export async function sendDraft(draft: ReturnType<typeof prepareDraft>, request: Request) {
  const { account, cover, files, title, html } = draft
  const replacements = new Map<string, string>()
  if ('serviceUrl' in account) {
    const bodyImages = Array.from(files, ([original, file], i) => {
      const src = 'wechat-pack://body/' + i
      replacements.set(original, src)
      return { src, ...pack(file) }
    })
    const payload = await compress(JSON.stringify({ title, html: html(replacements), bodyImages,
      coverImage: cover ? pack(cover) : null, wechatAccount: account.id, author: '' }))
    const result = await request(new URL(account.serviceUrl), {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Authorization: 'Bearer ' + account.token },
      body: new Uint8Array(payload),
    })
    if (result.success === false || result.ok === false || result.error || (result.errcode !== undefined && result.errcode !== 0) ||
        result.mediaId === account.token) throw new ActionError('草稿服务未确认成功，请核对公众号后台。')
    return mediaId(result.mediaId)
  }

  async function wechat(route: string, params: Record<string, string>, init?: RequestInit) {
    const url = new URL('https://api.weixin.qq.com/cgi-bin/' + route)
    url.search = new URLSearchParams(params).toString()
    const result = await request(url, init)
    if (result.errcode !== undefined && result.errcode !== 0) {
      const code = typeof result.errcode === 'number' ? String(result.errcode) : '未知'
      throw new ActionError('微信接口返回错误 ' + code + '，请核对公众号设置及草稿箱。')
    }
    return result
  }
  const token = await wechat('token', { grant_type: 'client_credential', appid: account.appId, secret: account.appSecret })
  const access_token = token.access_token
  if (typeof access_token !== 'string' || !access_token) throw new ActionError('微信未返回有效的访问令牌。')
  async function upload(file: ImageData, cover: boolean) {
    const body = new FormData()
    body.append('media', new Blob([new Uint8Array(file.data)], { type: file.contentType }), file.filename)
    const route = cover ? 'material/add_material' : 'media/uploadimg'
    return wechat(route, { access_token: String(access_token), ...(cover ? { type: 'image' } : {}) }, { method: 'POST', body })
  }
  const thumb = cover ? mediaId((await upload(cover, true)).media_id) : account.thumbMediaId
  for (const [source, file] of files) {
    const { url } = await upload(file, false)
    const safe = typeof url === 'string' ? url.replace(/^http:\/\//, 'https://') : ''
    if (!CDN.test(safe)) throw new ActionError('微信未返回有效的正文图片地址。')
    replacements.set(source, safe)
  }
  const result = await wechat('draft/add', { access_token }, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ articles: [{ article_type: 'news', title, content: html(replacements),
      author: '', digest: '', content_source_url: '', thumb_media_id: thumb, show_cover_pic: 1, need_open_comment: 1, only_fans_can_comment: 0 }] }),
  })
  if (result.media_id === access_token || result.media_id === account.appSecret) throw new ActionError('公众号草稿回执无效，请先核对后台。')
  return mediaId(result.media_id)
}
