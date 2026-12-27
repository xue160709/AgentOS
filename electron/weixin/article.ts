import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import ipaddr from 'ipaddr.js'
import { parse, type DefaultTreeAdapterMap } from 'parse5'

// Pin each HTTPS hop to a public address. No cookies, browser state or scripts.
export async function article(url: URL, signal: AbortSignal, hops = 0): Promise<string> {
  if (url.protocol !== 'https:' || url.username || url.password || url.port || hops > 4) throw Error('url')
  const { address } = await lookup(url.hostname, { family: 4 })
  if (ipaddr.parse(address).range() !== 'unicast') throw Error('address')
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(
      url,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_name, _opts, cb) => cb(null, address, 4),
        headers: { Accept: 'text/html, text/plain' },
      },
      resolve,
    ).once('error', reject)
  })
  const code = response.statusCode ?? 0
  if (code >= 300 && code < 400 && response.headers.location) {
    response.destroy()
    return article(new URL(response.headers.location, url), signal, hops + 1)
  }
  const type = response.headers['content-type'] ?? ''
  if (code !== 200 || !/^text\/(html|plain)\b/i.test(type)) {
    response.destroy()
    throw Error('format')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    if ((size += chunk.length) > 3000000) throw Error('size')
    chunks.push(chunk)
  }
  const raw = new TextDecoder(/charset=["']?([\w-]+)/i.exec(type)?.[1] || 'utf-8').decode(Buffer.concat(chunks))
  return type.startsWith('text/plain') ? raw.trim() : extractArticle(raw)
}

export function extractArticle(html: string) {
  type Node = DefaultTreeAdapterMap['node']
  const parts: string[] = []
  let main: Node | undefined
  function visit(n: Node, scan: boolean) {
    if ('tagName' in n) {
      if (/^(script|style|nav|footer|noscript|svg|head|aside|form)$/.test(n.tagName)) return
      if (scan && (n.tagName === 'article' || (!main && n.tagName === 'main'))) main = n
      if (!scan && /^(p|div|li|br|h[1-6]|section)$/.test(n.tagName)) parts.push('\n')
    }
    if (!scan && 'value' in n) parts.push(n.value)
    if ('childNodes' in n) for (const child of n.childNodes) visit(child, scan)
  }
  const doc = parse(html)
  visit(doc, true)
  visit(main ?? doc, false)
  return parts
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n/g, '\n\n')
    .trim()
}
