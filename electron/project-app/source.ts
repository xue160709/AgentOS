import { realpathSync, statSync } from 'node:fs'
import path from 'node:path'

export function canonicalDirectory(name: string) {
  if (!path.isAbsolute(name) || /[\x00-\x1f]/.test(name)) throw new Error('请选择本机的绝对目录路径')
  const root = realpathSync.native(name)
  if (!statSync(root).isDirectory()) throw new Error('所选路径不是文件夹')
  return root
}

export function folderAvailable(folder: string) {
  try { return canonicalDirectory(folder) === folder } catch { return false }
}
