import { net } from 'electron'
import { Readable } from 'node:stream'

// Electron 的 fetch 在 manual 模式会直接取消 302。逐跳交回 releases 校验目的地。
export const cliTransport: typeof fetch = (url, init) =>
  new Promise<Response>((resolve, reject) => {
    const signal = init?.signal
    signal?.throwIfAborted()
    const request = net.request({
      url: String(url),
      redirect: 'manual',
      credentials: 'omit',
      useSessionCookies: false,
    })
    request.setHeader('User-Agent', 'AgentOS-CLI-Manager')
    const accept = new Headers(init?.headers).get('accept')
    if (accept) request.setHeader('Accept', accept)
    const cancel = () => {
      request.abort()
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    request.once('close', () => signal?.removeEventListener('abort', cancel))
    request.on('error', reject)
    request.once('redirect', (status, _method, location) => {
      resolve(new Response(null, { status, headers: { location } }))
      request.abort()
    })
    request.once('response', (response) => {
      const status = response.statusCode
      if (status < 200 || status >= 300 || status === 204 || status === 205) {
        request.abort()
        reject(new Error('Download unavailable'))
        return
      }
      const headers = new Headers()
      const type = response.headers['content-type']
      if (type) headers.set('content-type', String(type))
      const length = response.headers['content-length']
      if (length) headers.set('content-length', String(length))
      resolve(
        new Response(Readable.toWeb(response as unknown as Readable) as ReadableStream<Uint8Array>, {
          status,
          headers,
        }),
      )
    })
    request.end()
  })
