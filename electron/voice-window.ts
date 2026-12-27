import type { BrowserWindow, IpcMainInvokeEvent, Rectangle } from 'electron'
import type { VoiceWindowContext } from '../src/desktop-types'

export type VoiceWindowHost = {
  main: () => BrowserWindow | null
  panel: () => BrowserWindow | null
  mainUrl: string
  panelUrl: string
}

export function ownsWindowDocument(event: IpcMainInvokeEvent, window: BrowserWindow | null, url: string) {
  return !!window && !window.isDestroyed() && event.sender === window.webContents &&
    !!event.senderFrame && event.senderFrame === event.sender.mainFrame &&
    event.senderFrame.url.split(/[?#]/)[0] === url
}

type Host = VoiceWindowHost & {
  open: () => void
  notify: (context: VoiceWindowContext | null) => void
  skills: (root: string) => Promise<string[]>
  resize: (height: number) => void
}

export function fitVoiceWindow(bounds: Rectangle, area: Rectangle, width: number, height: number): Rectangle {
  return {
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
    width, height,
  }
}

// The project path stays in Main. The detached panel can request names for
// the published target only, even if the project changes during discovery.
export function createVoiceWindowBridge(host: Host) {
  const fromPanel = (event: IpcMainInvokeEvent) => ownsWindowDocument(event, host.panel(), host.panelUrl)
  let current: { context: VoiceWindowContext; root: string } | null = null
  const clear = () => {
    current = null
    host.notify(null)
  }
  return {
    clear,
    openVoiceWindow(event: IpcMainInvokeEvent) {
      if (ownsWindowDocument(event, host.main(), host.mainUrl)) host.open()
    },
    publishVoiceContext(event: IpcMainInvokeEvent, input: (VoiceWindowContext & { root: string }) | null) {
      if (!ownsWindowDocument(event, host.main(), host.mainUrl)) return
      if (!input || typeof input.token !== 'string' || !input.token || input.token.length > 100 ||
          typeof input.project !== 'string' || typeof input.root !== 'string' ||
          (input.thread !== null && typeof input.thread !== 'string')) return clear()
      const context = { token: input.token, project: input.project.slice(0, 160), thread: input.thread?.slice(0, 160) ?? null }
      current = { context, root: input.root }
      host.notify(context)
    },
    getVoiceContext(event: IpcMainInvokeEvent) {
      return fromPanel(event) ? current?.context ?? null : null
    },
    async listVoiceSkills(event: IpcMainInvokeEvent, token: string) {
      const scope = current
      if (!fromPanel(event) || !scope?.root || token !== scope.context.token) return null
      try {
        const titles = await host.skills(scope.root)
        if (!fromPanel(event) || token !== current?.context.token) return null
        return [...new Set(titles.filter(title => title.trim() && title.length <= 160 && !/[\r\n]/.test(title)))]
      } catch {
        return null
      }
    },
    resizeVoiceWindow(event: IpcMainInvokeEvent, height: number | 'live') {
      if (!fromPanel(event)) return
      if (height === 'live') host.resize(372)
      else if (Number.isFinite(height) && height > 0) host.resize(Math.min(520, Math.max(140, Math.ceil(height))))
    },
  }
}
