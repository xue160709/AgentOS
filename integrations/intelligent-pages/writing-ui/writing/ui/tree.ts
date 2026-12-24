import type { Directory, Library, LibraryFile, LibraryNode } from '../contract'

export type ListedFile = LibraryFile & { location: string; ancestors: string[] }
export type Destination = { id: string; name: string }

export function catalog(library: Library) {
  const entries = new Map<string, ListedFile>()
  const destinations: Destination[] = []
  const articles: ListedFile[] = []
  const podcasts: ListedFile[] = []
  const walk = (nodes: LibraryNode[], files: ListedFile[], prefix: string, ancestors: string[]) => {
    for (const node of nodes) {
      if (node.kind === 'directory') {
        const name = prefix + node.name
        if (files === articles && !node.readonly) destinations.push({ id: node.id, name })
        walk(node.children, files, name + '/', [...ancestors, node.id])
      } else {
        const file = { ...node, location: prefix + node.name, ancestors }
        entries.set(node.id, file)
        files.push(file)
      }
    }
  }
  walk(library.articles, articles, '', [])
  walk(library.podcasts, podcasts, '', [])
  return { entries, destinations, articles, podcasts }
}
export function titleOf(file: LibraryFile) {
  return file.name.replace(/\.[^.]+$/, '')
}

export function insertFile(directories: Directory[], file: LibraryFile): Directory[] {
  function update(node: Directory): Directory {
    if (node.id === file.parent) {
      const folders = node.children.filter((child) => child.kind === 'directory')
      const files = node.children.filter((child) => child.kind !== 'directory' && child.id !== file.id)
      return { ...node, count: node.count + 1, modified: file.modified, children: [...folders, file, ...files] }
    }
    const children = node.children.map((child) => (child.kind === 'directory' ? update(child) : child))
    if (children.every((child, i) => child === node.children[i])) return node
    return { ...node, children, count: node.count + 1, modified: file.modified }
  }
  return directories.map(update)
}
