import type { LibraryCatalog, LibraryDocument, LibraryPreview, LibraryTarget } from '../../library-contract'

// A source can cover the same document as another root. Keep both links editable,
// but only count the document once and never expose unrelated roots in a group.
export function browseLibrary(data: LibraryCatalog, groupId: string) {
  const sources = data.sources
    .filter(source => !groupId || source.groupIds.includes(groupId))
    .sort((a, b) => b.addedAt - a.addedAt)
  const bySource = new Map<string, LibraryDocument[]>(sources.map(source => [source.id, []]))
  const byId = new Map<string, LibraryDocument>()
  for (const doc of data.documents) {
    for (const id of doc.sourceIds) {
      const files = bySource.get(id)
      if (!files) continue
      files.push(doc)
      byId.set(doc.id, doc)
    }
  }
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  for (const files of bySource.values()) files.sort((a, b) => order.compare(a.name, b.name))
  return { sources, bySource, byId }
}

export type LibraryView = ReturnType<typeof browseLibrary>

export function accessGroups(data: LibraryCatalog, groupIds: string[], projectId?: string) {
  return data.groups.filter(
    group =>
      data.enabled &&
      groupIds.includes(group.id) &&
      (group.access === 'all' || (projectId && group.access === 'projects' && group.projectIds.includes(projectId))),
  )
}

export function pathLines(value: string) {
  return [
    ...new Set(
      value
        .split(/\r?\n/)
        .map(line => line.trim().replace(/^(["'])(.+)\1$/, '$2'))
        .filter(Boolean),
    ),
  ]
}

export function fileLocation(path: string, root: string) {
  const base = root.replace(/[\\/]+$/, '')
  return path.startsWith(base + '/') || path.startsWith(base + '\\') ? path.slice(base.length + 1) : path
}

export function pageTarget(target: LibraryTarget): LibraryTarget {
  // Hits may also carry a snippet. Only forward approved target fields over IPC.
  const request: LibraryTarget = { documentId: target.documentId }
  if (target.revision) request.revision = target.revision
  if (target.page) request.page = target.page
  else if (target.line) request.line = Math.max(1, target.line - 5)
  return request
}

export function visibleLines(preview: Pick<LibraryPreview, 'startLine' | 'text' | 'lineCount'>) {
  return Math.max(1, Math.min(preview.lineCount - preview.startLine + 1, preview.text.split('\n').length))
}

// Indexing can finish between two snapshots. Refresh a search whenever the
// visible set or any of its revisions changes, even at constant progress.
export function searchVersion(view: LibraryView): string {
  return Array.from(view.byId.values(), doc => doc.id + ':' + doc.revision).join('/')
}

export function isLibraryImage(name: string) {
  return /\.(?:jpe?g|png|gif|webp)$/i.test(name)
}

// Preview only the raster data supplied by Main. Neither user paths nor remote links are image sources.
export function imagePreviewUrl(value?: string) {
  return value && /^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]/.test(value) ? value : undefined
}

const imageScales = [0.05, 0.1, 0.125, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
export function stepImageZoom(current: number, direction: 1 | -1) {
  const next = direction === 1 ? imageScales.find(n => n > current) : imageScales.filter(n => n < current).pop()
  return next ?? current
}
