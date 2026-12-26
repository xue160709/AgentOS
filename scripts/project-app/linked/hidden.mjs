// Only the test's main process imports this facade. Preserve real webContents,
// IPC, native BrowserWindow instances, and the production preload and renderer.
import { BrowserWindow as Window } from 'electron'
export * from 'electron'
export const BrowserWindow = new Proxy(Window, {
  construct(Target, [options]) {
    const win = new Target({ ...options, show: false, focusable: false, skipTaskbar: true,
      webPreferences: { ...options.webPreferences, backgroundThrottling: false } })
    win.show = win.showInactive = win.focus = () => {}
    return win
  },
})
export class Tray {
  on() {}
  setToolTip() {}
  destroy() {}
}
