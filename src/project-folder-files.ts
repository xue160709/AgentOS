import type { ProjectFolder } from './project-app/contract'

// Only the shell's file tree and preview use these handles. The main process
// resolves them against the current binding, never a path sent by a page.
const prefix = 'agentos-folder:'

export function projectFolderHandle(projectId: string, folderId: string): string {
  return prefix + encodeURIComponent(projectId) + '/' + encodeURIComponent(folderId)
}

export function parseFolderHandle(value: string) {
  if (!value.startsWith(prefix)) return null
  const parts = value.slice(prefix.length).split('/')
  if (parts.length !== 2 || parts.some(part => !part)) throw new Error('Folder unavailable')
  return { projectId: decodeURIComponent(parts[0]), folderId: decodeURIComponent(parts[1]) }
}

// Two attached repositories can both be called "src". Keep their short
// labels stable across a primary-folder switch without exposing parent paths.
export function folderLabel(folder: ProjectFolder, folders: ProjectFolder[]): string {
  const name = (item: ProjectFolder) => item.name.replace(/[\\/\u0000-\u001f]/g, ' ').trim() || 'Folder'
  const label = name(folder)
  const peers = folders.filter(item => name(item) === label)
  if (peers.length === 1) return label
  const position = peers.map(item => item.id).sort().indexOf(folder.id) + 1
  return label + ' (' + position + ')'
}

export function sourcePath(item: { folderLabel?: string; relativePath: string }) {
  return item.folderLabel ? item.folderLabel + '/' + item.relativePath : item.relativePath
}
