import { systemPreferences, type BrowserWindow } from 'electron'
import type { MacSpeechRecognitionService } from './speech-recognition'

const onExplicitHide = new WeakMap<BrowserWindow, () => void>()

export function bindSpeechOwner(
  owner: BrowserWindow,
  service: () => MacSpeechRecognitionService | null,
  onContextLost?: () => void,
) {
  const id = owner.id
  const release = () => {
    void service()?.releaseWindow(id)
    onContextLost?.()
  }
  if (onContextLost) onExplicitHide.set(owner, onContextLost)
  // macOS can emit hide on occlusion, or after a window has already reopened.
  // An actual app hide must also revoke windows which were already occluded.
  const hideObserver = process.platform === 'darwin'
    ? systemPreferences.subscribeLocalNotification('NSApplicationDidHideNotification', release)
    : undefined
  owner.on('hide', () => {
    if (!owner.isVisible() || owner.isMinimized()) release()
  })
  owner.on('minimize', release)
  owner.once('closed', () => {
    onExplicitHide.delete(owner)
    if (hideObserver !== undefined) systemPreferences.unsubscribeLocalNotification(hideObserver)
    release()
  })
  owner.webContents.on('render-process-gone', release)
  // 页内切换 hash 也会发 did-start-loading。只在主文档真正替换时释放，
  // SPA 页面变化交给录音开始时保存的 SDK 上下文判定。
  owner.webContents.on('did-start-loading', () => {
    if (owner.webContents.isLoadingMainFrame()) release()
  })
}

// On macOS the native hide notification may be delayed. Invalidate the old
// generation synchronously, before any final arriving in that interval.
export function hideSpeechWindow(owner: BrowserWindow, service: MacSpeechRecognitionService | null) {
  onExplicitHide.get(owner)?.()
  void service?.releaseWindow(owner.id)
  owner.hide()
}
