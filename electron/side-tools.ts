import { bindWorkspaceMedia } from './workspace-media'
import { session, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { userInfo } from 'node:os'
import { createRequire } from 'node:module'
import type { IPty } from '@lydell/node-pty'
import { browserUrl, type TerminalRequest } from '../src/side-tools'

export function bindSideTools(
  win: BrowserWindow,
  projectRoots: (id: string, folder?: string) => string[],
  entry: string,
) {
  const host = win.webContents
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === host &&
    !!event.senderFrame &&
    event.senderFrame === host.mainFrame &&
    event.senderFrame.url.split('#')[0] === new URL(entry).href.split('#')[0]
  bindWorkspaceMedia(win, projectRoots, trusted)
  const terminals = new Map<string, IPty>()
  const allowed = (url: string) => browserUrl(url) === url && new URL(url).origin !== new URL(entry).origin
  host.on('will-attach-webview', (event, prefs, params) => {
    if (!/^side-[a-f0-9-]{36}$/.test(params.partition) || !allowed(params.src)) {
      event.preventDefault()
      return
    }
    delete prefs.preload
    delete prefs.session
    prefs.partition = params.partition
    Object.assign(prefs, {
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
    })
    const isolated = session.fromPartition(params.partition)
    isolated.setPermissionRequestHandler((_wc, _permission, answer) => answer(false))
    isolated.setPermissionCheckHandler(() => false)
    isolated.removeListener('will-download', preventDownload)
    isolated.on('will-download', preventDownload)
    isolated.webRequest.onBeforeRequest((details, done) =>
      done({
        cancel:
          details.resourceType === 'mainFrame'
            ? !allowed(details.url)
            : !/^(https?|wss?|data|blob|about):/i.test(details.url),
      }),
    )
  })
  function preventDownload(event: Electron.Event) {
    event.preventDefault()
  }
  host.on('did-attach-webview', (_, guest) => {
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.on('will-navigate', (event, url) => {
      if (!allowed(url)) event.preventDefault()
    })
  })
  function stop(id: string) {
    const term = terminals.get(id)
    terminals.delete(id)
    term?.kill()
  }
  function dispose() {
    for (const id of terminals.keys()) stop(id)
  }
  host.on('did-start-navigation', (_event, _url, inPage, main) => {
    if (main && !inPage) dispose()
  })
  host.on('render-process-gone', dispose)
  host.once('destroyed', dispose)
  host.ipc.handle('side:terminal', (event, req: TerminalRequest) => {
    if (!trusted(event) || !/^[a-f0-9-]{36}$/.test(req.id)) throw Error('Invalid terminal request')
    const { id } = req
    const current = terminals.get(id)
    if (req.kind === 'close') return stop(id)
    if (req.kind === 'input') {
      if (typeof req.data === 'string') current?.write(req.data)
      return
    }
    const { cols, rows } = req
    if (![cols, rows].every((n) => Number.isInteger(n) && n > 0 && n <= 2000)) throw Error('Invalid terminal size')
    if (req.kind === 'resize') return current?.resize(cols, rows)
    if (req.kind !== 'start' || current) throw Error('Invalid terminal')
    const cwd = projectRoots(req.project, req.folder)[0]
    if (!cwd) throw Error('Project folder unavailable')
    const pty: typeof import('@lydell/node-pty') = createRequire(import.meta.url)('@lydell/node-pty')
    const shell = process.platform === 'win32' ? 'powershell.exe' : userInfo().shell || '/bin/sh'
    const term = pty.spawn(shell, [], {
      cwd,
      cols,
      rows,
      name: 'xterm-256color',
      env: { ...process.env, TERM: 'xterm-256color', ELECTRON_RUN_AS_NODE: undefined },
    })
    terminals.set(id, term)
    term.onData((data) => {
      if (terminals.get(id) === term) host.send('side:output', { id, data })
    })
    term.onExit(({ exitCode }) => {
      if (terminals.get(id) !== term) return
      terminals.delete(id)
      host.send('side:output', { id, data: String(exitCode), exited: true })
    })
  })
}
