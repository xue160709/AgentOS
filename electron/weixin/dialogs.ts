import { clipboard, dialog, type BrowserWindow } from 'electron'
import { open, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { imageName, maxBytes, type SelectedFile } from './media'

export async function chooseFiles(win: BrowserWindow, screenshot: boolean, signal: AbortSignal): Promise<SelectedFile[]> {
  if (screenshot) {
    const image = clipboard.readImage()
    if (image.isEmpty()) throw Error('clipboard')
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', message: '把剪贴板中的图片发到本人微信？', icon: image.resize({width: 200}),
      buttons: ['取消', '发到微信'], defaultId: 0, cancelId: 0, signal,
    })
    if (response !== 1) return []
    signal.throwIfAborted()
    return [{ name: 'screenshot.png', bytes: image.toPNG() }]
  }
  const result = await dialog.showOpenDialog(win, { title: '选择发到本人微信的文件', buttonLabel: '发到微信',
    properties: ['openFile', 'multiSelections', 'dontAddToRecent'] })
  if (result.canceled) return []
  const files: SelectedFile[] = []
  let remaining = maxBytes
  for (const path of result.filePaths) {
    signal.throwIfAborted()
    const handle = await open(path, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !stat.size || stat.size > remaining) throw Error('size')
      const bytes = Buffer.alloc(stat.size)
      let offset = 0
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (!read.bytesRead) throw Error('changed')
        offset += read.bytesRead
      }
      remaining -= bytes.length
      files.push({ name: basename(path), bytes })
    } finally { await handle.close() }
  }
  return files
}

export async function saveFile(win: BrowserWindow, name: string, read: () => Promise<Buffer>, signal: AbortSignal) {
  const image = name === 'image.jpg' ? await read() : undefined
  signal.throwIfAborted()
  const result = await dialog.showSaveDialog(win, { defaultPath: image ? imageName(image) : name })
  if (result.canceled || !result.filePath) return false
  signal.throwIfAborted()
  const bytes = image ?? await read()
  signal.throwIfAborted()
  await writeFile(result.filePath, bytes, { signal, mode: 0o600 })
  return true
}
