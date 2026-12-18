import type { BrowserWindow } from 'electron'
import type { MacSpeechRecognitionService } from './speech-recognition'

export function bindSpeechOwner(owner: BrowserWindow, service: () => MacSpeechRecognitionService | null) {
  const id = owner.id
  const release = () => { void service()?.releaseWindow(id) }
  owner.on('hide', release)
  owner.on('minimize', release)
  owner.on('closed', release)
  owner.webContents.on('render-process-gone', release)
  owner.webContents.on('did-start-loading', release)
}

// On macOS the native hide notification may be delayed. Invalidate the old
// generation synchronously, before any final arriving in that interval.
export function hideSpeechWindow(owner: BrowserWindow, service: MacSpeechRecognitionService | null) {
  void service?.releaseWindow(owner.id)
  owner.hide()
}
