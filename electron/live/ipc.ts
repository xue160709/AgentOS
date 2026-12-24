import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { LiveControl, LiveWorkspace } from '../../src/live/contract'
import type { LiveController } from './controller'

type Target = () => BrowserWindow | null

// 同一个 preload 用于多个窗口。只接受指定窗口当前的顶层本机文档，拒绝预览页面、子框架和旧主文档。
export function liveHandlers(controller: LiveController, options: {
  main: Target; panel: Target; mainUrl: string; panelUrl: string; settings: () => void
}) {
  function owns(event: IpcMainInvokeEvent, window: BrowserWindow | null, url: string) {
    return !!window && !window.isDestroyed() && event.sender === window.webContents &&
      !!event.senderFrame && event.senderFrame === event.sender.mainFrame &&
      event.senderFrame.url.split(/[?#]/)[0] === url
  }
  const main = (event: IpcMainInvokeEvent) => owns(event, options.main(), options.mainUrl)
  const panel = (event: IpcMainInvokeEvent) => owns(event, options.panel(), options.panelUrl) && options.panel()?.isVisible()
  const unavailable = { configured: false, error: 'unavailable' } as const
  return {
    getGeminiLiveKeyStatus(event: IpcMainInvokeEvent) {
      return main(event) || panel(event) ? controller.keys.status() : unavailable
    },
    setGeminiLiveKey(event: IpcMainInvokeEvent, key: unknown) {
      if (!main(event)) return unavailable
      const result = controller.keys.update(key)
      if (!result.error) controller.stop('changed')
      return result
    },
    openGeminiLiveSettings(event: IpcMainInvokeEvent) {
      if (!panel(event) || !options.main() || options.main()?.isDestroyed()) return false
      options.settings()
      return true
    },
    controlGeminiLive(event: IpcMainInvokeEvent, request: LiveControl) {
      return panel(event) ? controller.control(request) : { ok: false, error: 'unavailable' }
    },
    sendGeminiLiveAudio(event: IpcMainInvokeEvent, id: string, pcm: ArrayBuffer) {
      if (panel(event)) controller.audio(id, pcm)
    },
    sendGeminiLiveWorkspace(event: IpcMainInvokeEvent, id: string, snapshot: LiveWorkspace) {
      if (main(event)) controller.workspace(id, snapshot)
    },
  }
}
