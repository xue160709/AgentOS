import { BrowserWindow, clipboard, dialog, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { cleanArticle, plainText, printArticle, PRINT_CSP, webAddress } from './article'
import { platforms } from '../writing-ui/agentos/ui/model/followers'
import { exportName, saveExport, selectDestination } from './destination'

type Options = {
  window: () => Electron.BrowserWindow | undefined
  check: () => void
  confirm: (title: string, detail: string) => Promise<boolean>
}

function fields(input: unknown, keys: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || !keys.every(key => Object.prototype.hasOwnProperty.call(input, key))) {
    throw new Error('导出参数无效。')
  }
  return input as Record<string, unknown>
}

async function chooseDestination(owner: BrowserWindow, check: () => void, name: string, extension: 'pdf' | 'md' | 'csv') {
  const format = extension === 'md' ? 'Markdown' : extension === 'csv' ? 'CSV' : 'PDF'
  const save = await dialog.showSaveDialog(owner, {
    title: '导出 ' + format, defaultPath: name, filters: [{ name: format, extensions: [extension] }],
    showsTagField: false, properties: ['dontAddToRecent'],
  })
  if (save.canceled || !save.filePath) return
  check()
  return selectDestination(save.filePath, extension)
}

// The spreadsheet export is strictly the six-platform numeric timeline, never
// a free-form payload. Blank input cells are allowed only in the fixed template.
function followersCsv(input: Record<string, unknown>) {
  const text = plainText(input.text).replaceAll('\r\n','\n')
  const header = '日期,平台,粉丝总数'
  const template = header + '\n' + platforms.map(([,name]) => ',' + name + ',\n').join('')
  const invalid = () => new Error('粉丝记录格式无效，请核对日期、平台和人数。')
  if (input.title === '粉丝模板' && text === template) return text
  if (input.title !== '粉丝记录') throw invalid()
  const [first, ...lines] = text.replace(/\n$/, '').split('\n')
  if (first !== header || !lines.length) throw invalid()
  const seen = new Set<string>()
  for (const line of lines) {
    const match = /^(\d{4}-\d{2}-\d{2}),([a-z]+),(0|[1-9]\d{0,15})$/.exec(line)
    if (!match) throw invalid()
    const [,day,channel,count] = match
    const key = day + ':' + channel
    if (seen.has(key) || !platforms.some(([id]) => channel === id) ||
        !Number.isSafeInteger(Number(count)) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0,10) !== day) throw invalid()
    seen.add(key)
  }
  return text
}

export function createPageExports(options: Options) {
  const partition = 'writing-print-' + randomUUID()
  let busy = false
  let disposed = false
  let abortPrint: (() => void) | undefined

  async function print(document: string, check: () => void) {
    // No temporary HTML, renderer preload, persistent profile or remote fetch.
    const suite = session.fromPartition(partition, { cache: false })
    const scheme = 'agentos-print'
    const url = scheme + '://article/' + randomUUID()
    const stopDownload = (event: Electron.Event) => event.preventDefault()
    suite.setPermissionRequestHandler((_web, _permission, respond) => respond(false))
    suite.setPermissionCheckHandler(() => false)
    suite.on('will-download', stopDownload)
    suite.webRequest.onBeforeRequest((request, respond) => {
      const document = request.resourceType === 'mainFrame' && request.url === url
      const picture = request.resourceType === 'image' && /^data:image\/(?:png|jpeg|gif|webp);base64,/.test(request.url)
      respond({ cancel: !document && !picture })
    })
    suite.protocol.handle(scheme, request => {
      if (request.url !== url || request.method !== 'GET') return new Response(null, { status: 403 })
      return new Response(document, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PRINT_CSP,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      } })
    })
    let win: BrowserWindow | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      check()
      const printer = new BrowserWindow({
        show: false, width: 794, height: 1123, skipTaskbar: true, focusable: false,
        webPreferences: {
          session: suite, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false,
          nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webviewTag: false,
          webSecurity: true, allowRunningInsecureContent: false, spellcheck: false, devTools: false,
          backgroundThrottling: false, navigateOnDragDrop: false,
        },
      })
      win = printer
      const contents = printer.webContents
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      contents.on('will-navigate', event => event.preventDefault())
      contents.on('will-frame-navigate', event => event.preventDefault())
      contents.on('will-redirect', event => event.preventDefault())
      contents.on('will-attach-webview', event => event.preventDefault())
      const interrupted = new Promise<never>((_, reject) => {
        abortPrint = () => reject(new Error('导出已取消。'))
        timer = setTimeout(() => reject(new Error('PDF 排版超时，请缩短正文或压缩图片。')), 45_000)
      })
      const render = async () => {
        await printer.loadURL(url)
        check()
        if (printer.isDestroyed() || contents.getURL() !== url) throw new Error('打印页面已关闭或失效。')
        return contents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })
      }
      return await Promise.race([render(), interrupted])
    } finally {
      if (timer) clearTimeout(timer)
      abortPrint = undefined
      if (win && !win.isDestroyed()) win.destroy()
      suite.protocol.unhandle(scheme)
      suite.removeListener('will-download', stopDownload)
      suite.webRequest.onBeforeRequest(null)
    }
  }

  async function call(method: string, args: unknown[]): Promise<unknown> {
    const owner = options.window()
    function check() {
      if (disposed || !owner || owner.isDestroyed() || options.window() !== owner) throw new Error('原页面已关闭。')
      options.check()
    }
    check()
    if (busy) throw new Error('请先完成当前的导出或确认。')
    if (!owner || !Array.isArray(args)) throw new Error('无法执行导出。')
    busy = true
    try {
      if (method === 'copy' && args.length === 1) {
        // Reader copies Markdown as plain text; Writing also supplies an inline article fragment.
        const richRequest = Boolean(args[0] && Object.prototype.hasOwnProperty.call(args[0], 'html'))
        const value = fields(args[0], richRequest ? ['text', 'html'] : ['text'])
        const text = plainText(value.text)
        const article = cleanArticle(richRequest ? value.html : '')
        const rich = Boolean(article.preview || article.imageCount)
        if (!text.trim() && !rich) throw new Error('没有可复制的内容。')
        const preview = (text || article.preview).replace(/\s+/g, ' ').trim()
        const detail = [
          '本次操作将替换系统剪贴板中的内容。',
          rich ? `文章排版与纯文本 · ${text.length} 字 · ${article.imageCount} 张图片` : `纯文本 · ${text.length} 字`,
          preview.slice(0, 180) + (preview.length > 180 ? '…' : ''),
          rich && article.preview && !preview.startsWith(article.preview) ? '排版预览  ' + article.preview : '',
        ].filter(Boolean).join('\n\n')
        if (!await options.confirm('允许项目页面复制内容？', detail)) throw new Error('已取消复制。')
        check()
        clipboard.write(rich ? { text, html: article.html } : { text })
        return
      }
      if (method === 'openExternal' && args.length === 1) {
        const address = webAddress(args[0])
        if (!address) throw new Error('只能打开没有登录凭据的 HTTP 或 HTTPS 网页。')
        if (!await options.confirm('在浏览器中打开网页？', address)) return
        check()
        await shell.openExternal(address)
        return
      }
      if (method === 'exportCsv' && args.length === 1) {
        const input = fields(args[0], ['title','text'])
        const text = followersCsv(input)
        const destination = await chooseDestination(owner, check, exportName(input.title,'csv'), 'csv')
        if (!destination) return false
        await saveExport(destination, Buffer.from('\ufeff' + text, 'utf8'), check)
        return true
      }
      if (method === 'exportMarkdown' && args.length === 1) {
        const input = fields(args[0], ['title', 'text'])
        const name = exportName(input.title, 'md')
        const text = plainText(input.text)
        if (!text.trim()) throw new Error('没有可导出的正文。')
        const destination = await chooseDestination(owner, check, name, 'md')
        if (!destination) return false
        // Write the Markdown source as UTF-8. Never render it or follow its links.
        await saveExport(destination, Buffer.from(text, 'utf8'), check)
        return true
      }
      if (method === 'pdf' && args.length === 2 && typeof args[0] === 'string' && args[0].trim()) {
        // The document ID is opaque. It is never a path or a file-reading capability.
        const input = fields(args[1], ['html', 'title'])
        const name = exportName(input.title, 'pdf')
        const article = cleanArticle(input.html)
        if (!article.preview && !article.imageCount) throw new Error('没有可导出的正文。')
        const destination = await chooseDestination(owner, check, name, 'pdf')
        if (!destination) return false
        const bytes = await print(printArticle(name.slice(0, -4), article.html), check)
        check()
        await saveExport(destination, bytes, check)
        return true
      }
      throw new Error('不支持该导出请求。')
    } catch (error) {
      // Never expose the path selected in a native dialog to the project page.
      if (error instanceof Error && ('path' in error || 'dest' in error || 'syscall' in error)) {
        throw new Error('无法访问所选位置，请选择可写的本地文件夹。')
      }
      throw error
    } finally { busy = false }
  }

  return {
    call,
    dispose() { disposed = true; abortPrint?.() },
  }
}
