import { clipboard, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { workspaceMedia, type FileTarget, type FileAction } from '../src/workspace-media'
import { STATIC_PREVIEW_SCHEME } from './local-app-runtime/static'

type Roots = (id: string, folder?: string) => string[]
type Permit = { file: string; root: string; project: string; mime: string }
function inside(root: string, file: string) {
  const path = relative(root, file)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

async function resolveItem(roots: Roots, project: string, { source, folder, literal }: FileTarget) {
  if (
    !source ||
    typeof source !== 'string' ||
    source.length > 8192 ||
    /[\x00-\x1f]/.test(source) ||
    (folder !== undefined && typeof folder !== 'string') ||
    /^[/\\]{2}/.test(source)
  )
    throw Error('Invalid path')
  const candidates = roots(project, folder)
  let path = literal ? source : source.split(/[?#]/)[0]
  if (/^file:/i.test(source)) path = fileURLToPath(source)
  else if (!literal) {
    try {
      path = decodeURIComponent(path)
    } catch {}
  }
  if (!path || /^[/\\]{2}/.test(path) || (!isAbsolute(path) && /^[a-z][\w+.-]*:/i.test(path)))
    throw Error('Invalid path')
  for (const root of candidates) {
    const candidate = resolve(root, path)
    if (!inside(root, candidate)) continue
    try {
      const [base, file] = await Promise.all([realpath(root), realpath(candidate)])
      if (!inside(base, file)) continue
      const info = await stat(file)
      if (!info.isFile() && !info.isDirectory()) continue
      return { file, root, project, directory: info.isDirectory() }
    } catch {
      continue
    }
  }
  throw Error('File unavailable in project')
}

// The main window session has its own protocol table, separate from Runtime preview partitions.
// An unguessable URL grants access to one verified file, never an entire directory.
export function bindWorkspaceMedia(win: BrowserWindow, roots: Roots, trusted: (e: IpcMainInvokeEvent) => boolean) {
  const host = win.webContents
  const permits = new Map<string, Permit>()
  const protocol = host.session.protocol
  protocol.handle(STATIC_PREVIEW_SCHEME, async (request) => {
    const item = permits.get(request.url)
    if (!item || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    try {
      if (
        !roots(item.project).includes(item.root) ||
        (await realpath(item.file)) !== item.file ||
        !inside(await realpath(item.root), item.file)
      )
        return new Response(null, { status: 403 })
      const { size } = await stat(item.file)
      const result = new Headers({ 'Accept-Ranges': 'bytes' })
      let start = 0,
        end = size - 1
      const range = request.headers.get('range')
      if (range) {
        const parsed = /^bytes=(\d*)-(\d*)$/.exec(range)
        if (parsed) {
          start = parsed[1] ? Number(parsed[1]) : Math.max(0, size - Number(parsed[2]))
          if (parsed[1] && parsed[2]) end = Math.min(end, Number(parsed[2]))
        }
        if (!parsed || start > end || !Number.isSafeInteger(start))
          return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
        result.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
      }
      result.set('Content-Length', String(end - start + 1))
      result.set('Content-Type', item.mime)
      result.set('Cache-Control', 'no-store')
      result.set('X-Content-Type-Options', 'nosniff')
      if (item.mime === 'text/html')
        result.set(
          'Content-Security-Policy',
          "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'",
        )
      const init = { status: range ? 206 : 200, headers: result }
      if (request.method === 'HEAD' || !size) return new Response(null, init)
      const file = await open(item.file, 'r')
      const stream = file.createReadStream({ start, end, autoClose: true })
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, init)
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  host.ipc.handle('side:media-open', async (event, project: string, source: string, folder?: string) => {
    if (
      !trusted(event) ||
      typeof project !== 'string' ||
      typeof source !== 'string' ||
      (folder !== undefined && typeof folder !== 'string')
    )
      throw Error('Invalid preview request')
    const media = workspaceMedia(source)
    if (!media || media.remote) throw Error('Unsupported preview')
    const resolved = await resolveItem(roots, project, { source, folder })
    if (resolved.directory || workspaceMedia(resolved.file)?.mime !== media.mime)
      throw Error('Unsupported preview')
    const item = { ...resolved, mime: media.mime }
    const url = STATIC_PREVIEW_SCHEME + '://media-' + randomUUID() + '/file.' + item.file.split('.').pop()
    permits.set(url, item)
    return url
  })
  // Resolve again at the time of the action. A tab keeps the exact file granted
  // to its preview, even after the order of attached folders changes.
  host.ipc.handle('side:file-action', async (event, project: string, target: FileTarget, action: FileAction) => {
    if (
      !trusted(event) ||
      typeof project !== 'string' ||
      !target ||
      typeof target.source !== 'string' ||
      (action !== 'copy' && action !== 'reveal')
    )
      return false
    try {
      if (/^https?:\/\//i.test(target.source)) {
        const url = new URL(target.source)
        if (action !== 'copy' || url.username || url.password) return false
        clipboard.writeText(target.source)
        return true
      }
      const permit = permits.get(target.source)
      if (permit && permit.project !== project) return false
      const item = await resolveItem(roots, project, permit ? { source: permit.file, literal: true } : target)
      if (permit && (item.file !== permit.file || item.directory || !roots(project).includes(permit.root)))
        return false
      if (action === 'copy') clipboard.writeText(item.file)
      else if (item.directory && !(process.platform === 'darwin' && /\.app$/i.test(item.file)))
        return (await shell.openPath(item.file)) === ''
      else shell.showItemInFolder(item.file)
      return true
    } catch {
      return false
    }
  })
  host.ipc.on('side:media-release', (event, url: string) => {
    if (event.senderFrame === host.mainFrame) permits.delete(url)
  })
  host.on('did-start-navigation', (_event, _url, inPage, main) => {
    if (main && !inPage) permits.clear()
  })
  host.on('render-process-gone', () => permits.clear())
  host.once('destroyed', () => {
    permits.clear()
    protocol.unhandle(STATIC_PREVIEW_SCHEME)
  })
}
