import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { WebContentsView, type BrowserWindow } from 'electron'
import { PROJECT_APP_METHODS } from '../../src/project-app/contract'
import type { WebBounds } from '../../src/project-app/extensions'
import { redactRuntimeLine } from '../local-app-runtime/child-process'

type Options = {
  window: () => BrowserWindow | null
  root: string
  origins: string[]
  call: (method: string, args: unknown[]) => Promise<unknown>
  ready: () => Promise<void>
  failed: (message: string) => void
}

const SCHEME = 'agentos-app'
// The child view owns native hit testing above the host. Keep its first row
// draggable without shifting the document or covering links and form controls.
const titleDragCSS = `
  body::before {
    content: '';
    position: fixed;
    inset: 0 0 auto;
    height: 40px;
    pointer-events: none;
    -webkit-app-region: drag;
  }
  :is(button, a, input, textarea, select, summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [contenteditable], [tabindex], [draggable=true], .no-drag) {
    -webkit-app-region: no-drag;
  }
`
const MAX_BODY = 5 * 1024 * 1024
const methods = new Set(Object.keys(PROJECT_APP_METHODS).filter(method => !/^(reading|writing)\./.test(method)))
const contentTypes = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm',
}))

// 仅服务打包器自己的产物，目录里即使出现密钥、源映射或链接也不对页面开放。
async function asset(root: string, url: URL, method: string, policy: string) {
  const missing = () => new Response(null, { status: 404 })
  try {
    const file = decodeURIComponent(url.pathname.slice(1))
    if (!['index.html', 'main.js', 'main.css'].includes(file) &&
      !/^assets\/[^/\\:\x00-\x1f]+\.(?:png|jpe?g|gif|webp|svg|ico|avif|woff2?|[ot]tf|wasm)$/i.test(file)) return missing()
    const mime = contentTypes.get(extname(file).toLowerCase())
    const target = join(root, file)
    if (!mime || (await realpath(target)).normalize() !== target.normalize()) return missing()
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let streaming = false
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.nlink !== 1 || (await realpath(target)).normalize() !== target.normalize()) return missing()
      const headers = {
        'Content-Type': mime, 'Content-Length': String(info.size), 'Content-Security-Policy': policy,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-DNS-Prefetch-Control': 'off', 'Cross-Origin-Resource-Policy': 'same-origin',
      }
      if (method === 'HEAD') return new Response(null, { headers })
      const response = new Response(Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>, { headers })
      streaming = true
      return response
    } finally {
      if (!streaming) await handle.close()
    }
  } catch { return missing() }
}

async function packet(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > MAX_BODY) return
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > MAX_BODY) { await reader.cancel(); return }
    chunks.push(value)
  }
  const data = JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
  if (data && methods.has(data.method) && Array.isArray(data.args) && data.args.length <= 8) {
    return data as { method: string; args: unknown[] }
  }
}

// 在独立世界里观察真实布局。隐藏的 WebContentsView 不保证会触发动画帧，
// 因此用两次独立的布局采样，兼容延迟渲染、CSS 显隐切换和图片解码。
const firstContent = `new Promise(resolve => {
  function visible(element, rect) {
    let left = Math.max(0, rect.left), top = Math.max(0, rect.top)
    let right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom)
    if (right <= left || bottom <= top) return false
    for (let node = element; node; node = node.parentElement || node.getRootNode().host) {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.opacity === '0' || style.contentVisibility === 'hidden' ||
          node === element && style.visibility !== 'visible') return false
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const box = node.getBoundingClientRect()
        if (style.overflowX !== 'visible') { left = Math.max(left, box.left); right = Math.min(right, box.right) }
        if (style.overflowY !== 'visible') { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom) }
        if (right <= left || bottom <= top) return false
      }
    }
    return true
  }
  function content(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.data.trim()) continue
        range.selectNodeContents(node)
        const parent = node.parentElement || node.getRootNode().host
        if (parent && visible(parent, range.getBoundingClientRect())) return true
      } else {
        if (node.shadowRoot && content(node.shadowRoot)) return true
        const primitive = node.matches('input, button, select, textarea, progress, meter, canvas, video, audio[controls], [contenteditable=true], svg :is(path, rect, line, circle, ellipse, polygon, polyline, use, image)') ||
          (node.matches('img') && node.complete && node.naturalWidth > 0)
        if (primitive && visible(node, node.getBoundingClientRect())) return true
      }
    }
    return false
  }
  let prior = false
  function sample() {
    const root = document.getElementById('root')
    const rendered = !!root && (content(root) || (root.shadowRoot && content(root.shadowRoot)))
    if (prior && rendered) return resolve(true)
    prior = rendered
    setTimeout(sample, 70)
  }
  sample()
})`

function clipped(bounds: WebBounds | null, parent: BrowserWindow) {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return null
  const zoom = parent.webContents.getZoomFactor()
  const { width, height } = parent.getContentBounds()
  const x = Math.max(0, Math.ceil(bounds.x * zoom))
  const y = Math.max(0, Math.ceil(bounds.y * zoom))
  const right = Math.min(width, Math.floor((bounds.x + bounds.width) * zoom))
  const bottom = Math.min(height, Math.floor((bounds.y + bounds.height) * zoom))
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

export function createWebView(options: Options) {
  const owner = options.window()
  if (!owner || owner.isDestroyed()) throw Error('项目窗口已关闭。')
  const parent = owner
  const origins = new Set(options.origins.map(value => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.origin !== value || !/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(url.hostname)) throw Error('外联地址无效。')
    return url.origin
  }))
  const approved = Array.from(origins).join(' ')
  const policy = [
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' " + approved, "img-src 'self' data: blob: " + approved,
    "font-src 'self' data: " + approved, "media-src 'self' data: blob: " + approved,
  ].join('; ')
  const key = randomUUID()
  const origin = SCHEME + '://' + key
  const entry = origin + '/index.html'
  const blank = origin + '/__layout'
  const own = (url: URL) => url.protocol === SCHEME + ':' && url.host === key && !url.username && !url.password
  const view = new WebContentsView({ webPreferences: {
    sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true, webviewTag: false,
    allowRunningInsecureContent: false, devTools: false, disableDialogs: true, navigateOnDragDrop: false,
    partition: SCHEME + '-' + key,
  } })
  const contents = view.webContents
  const session = contents.session
  let closed = false, started = false, committed = false, pending = 0
  let rect: WebBounds | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const current = () => !closed && !contents.isDestroyed() && !parent.isDestroyed() && parent === options.window()
  const trusted = () => current() && contents.getURL().startsWith(origin + '/')

  function dispose() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    release()
    parent.removeListener('closed', dispose)
    try { session.protocol.unhandle(SCHEME) } catch { /* 注册尚未完成 */ }
    try { parent.contentView.removeChildView(view) } catch { /* 窗口可能已销毁 */ }
    try { if (!contents.isDestroyed()) contents.close() } catch { /* 关闭中 */ }
    // Electron 缓存分区。移除捕获窗口和会话的监听，避免它们在后续版本中继续存活。
    try {
      session.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }))
      void Promise.allSettled([session.closeAllConnections(), session.clearStorageData(), session.clearCache()])
    } catch { /* 主进程正在退出 */ }
  }
  function fail(message: string) {
    if (closed) return
    dispose()
    options.failed(message)
  }
  async function sdk(request: Request) {
    const reject = (message = '应用请求无效。') => Response.json({ ok: false, message })
    const source = request.headers.get('origin')
    if (request.method !== 'POST' || (source !== null && source !== origin) || !trusted() || pending >= 32 ||
      request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reject()
    pending++
    try {
      const input = await packet(request).catch(() => undefined)
      if (!input) return reject()
      // 首次渲染期间的 useEffect 可排队，但就绪之前绝不能访问数据。销毁也会释放等待者。
      await gate
      if (!committed || !trusted() || request.signal.aborted) return reject()
      const value = await options.call(input.method, input.args)
      return trusted() ? Response.json({ ok: true, value }) : reject()
    } catch (error) {
      return reject(error instanceof Error ? redactRuntimeLine(error.message).slice(0, 500) : undefined)
    } finally { pending-- }
  }

  try {
    session.protocol.handle(SCHEME, async request => {
      const url = new URL(request.url)
      if (!current() || !own(url)) return new Response(null, { status: 403 })
      if (request.url === blank && request.method === 'GET' && !committed) {
        return new Response('<!doctype html><html></html>', { headers: {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        } })
      }
      if (url.pathname === '/sdk') return request.method === 'POST' ? sdk(request) : new Response(null, { status: 405 })
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
      return asset(options.root, url, request.method, policy)
    })
    // 外联只限用户确认的 HTTPS 来源。授权 API 和图片不等于允许加载远端可执行脚本。
    session.webRequest.onBeforeRequest((details, done) => {
      const type = details.resourceType
      let allowed = false
      try {
        const url = new URL(details.url)
        if (current() && (details.webContentsId === undefined || details.webContentsId === contents.id)) {
          if (type === 'mainFrame') allowed = !committed && (details.url === entry || details.url === blank)
          else if (type === 'subFrame' || type === 'object') allowed = false
          else if (own(url)) allowed = true
          else if (/^(image|font|media)$/.test(type) && /^(data|blob):$/.test(url.protocol)) allowed = true
          else if (/^(xhr|image|font|media)$/.test(type)) {
            allowed = !url.username && !url.password && origins.has(url.origin)
          }
        }
      } catch { /* 非法 URL 默认拒绝 */ }
      done({ cancel: !allowed })
    })
    session.setPermissionRequestHandler((_wc, _permission, answer) => answer(false))
    session.setPermissionCheckHandler(() => false)
    session.setDevicePermissionHandler(() => false)
    session.on('will-download', event => event.preventDefault())
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-attach-webview', event => event.preventDefault())
    contents.on('will-frame-navigate', event => event.preventDefault())
    contents.on('will-navigate', event => event.preventDefault())
    contents.on('will-redirect', event => event.preventDefault())
    // 入口模块在 loadURL 返回前就可能部分绘制再抛错。只响应 Chromium 的未捕获异常，
    // 普通库日志、加载可选资源失败和已运行页面的后续错误都不触发版本回退。
    contents.on('console-message', (_event, level, message) => {
      if (!committed && level === 3 && /^Uncaught(?:\s|$)/.test(message)) fail('项目网页启动脚本出错，请检查入口和运行依赖。')
    })
    contents.once('render-process-gone', () => fail('项目网页已退出，请重试。'))
    contents.once('destroyed', () => fail('项目网页已关闭。'))
    parent.once('closed', dispose)
    view.setVisible(false)
    parent.contentView.addChildView(view)
  } catch (error) {
    dispose()
    throw error
  }

  async function start(initial: WebBounds) {
    timer = setTimeout(() => fail('项目网页启动超时。请先在 #root 显示内容，再等待 SDK 返回。'), 20_000)
    try {
      // Electron 30 不会把隐藏子视图的首次尺寸同步给 Chromium。先在不含脚本的
      // 空文档上同步尺寸，再隐藏并加载候选。图表初次初始化也能读到真实的视口。
      await contents.loadURL(blank)
      if (!current()) return
      view.setVisible(true)
      view.setBounds(rect ?? initial)
      view.setVisible(false)
      await contents.loadURL(entry)
      if (trusted() && process.platform === 'darwin') await contents.insertCSS(titleDragCSS)
      if (!trusted()) throw Error()
      const rendered = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code: firstContent }])
      if (!trusted() || rendered !== true) throw Error()
      await options.ready()
      if (!current()) return
      clearTimeout(timer)
      committed = true
      release()
      if (rect) {
        view.setVisible(true)
        view.setBounds(rect)
      }
    } catch { fail('项目网页加载失败，请检查入口和构建结果。') }
  }

  function layout(bounds: WebBounds | null) {
    if (!current()) return
    rect = clipped(bounds, parent)
    if (!rect) {
      if (contents.isFocused()) parent.webContents.focus()
      view.setVisible(false)
      return
    }
    if (committed) {
      view.setVisible(true)
      view.setBounds(rect)
    }
    if (!started) {
      started = true
      void start(rect)
    }
  }
  // Only a page that handles this event synchronously can keep its session.
  // Pass a string across Chromium worlds, never a host object or capability.
  async function navigate(id: string) {
    if (!committed || !trusted()) return false
    const code = `!window.dispatchEvent(new CustomEvent('agentos:navigate', {
      cancelable: true, detail: ${JSON.stringify(id)}
    }))`
    const handled = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code }])
    return trusted() && handled === true
  }
  return { layout, dispose, navigate }
}
