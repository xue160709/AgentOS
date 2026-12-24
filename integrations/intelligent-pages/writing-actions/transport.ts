import { ActionError, record } from './config'

export type Request = (url: URL, init?: RequestInit) => Promise<Record<string, unknown>>

/** Destinations are assembled in the main process. Do not forward secrets to redirects. */
export function transport(check: () => void, signal: AbortSignal, send: typeof fetch): Request {
  return async (url, init) => {
    check()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(cancel, 120000)
    try {
      const response = await send(url, {
        ...init, signal: controller.signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
      })
      check()
      if (!response.ok || response.redirected || (response.url && response.url !== url.href)) {
        await response.body?.cancel().catch(() => {})
        throw new ActionError('目标服务请求失败，HTTP ' + response.status + '。请先核对目标端，避免重复提交。')
      }
      const reader = response.body?.getReader()
      if (!reader) throw Error()
      const chunks: Uint8Array[] = []
      let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 512 * 1024) {
          await reader.cancel()
          throw Error()
        }
        chunks.push(value)
      }
      check()
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!record(result)) throw Error()
      return result
    } catch (error) {
      if (error instanceof ActionError) throw error
      throw new ActionError('未取得目标服务的有效回执，请先核对目标端，避免重复提交。')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  }
}
