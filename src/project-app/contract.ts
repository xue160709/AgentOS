/** The first folder is the default cwd. Positions never identify a folder. */
export type ProjectFolder = { id: string; path: string; name: string }
export type HomeBinding = { root: string; appId: string; enabled: boolean }
export type ProjectSpace = { folders: ProjectFolder[]; home?: HomeBinding }

export function normalizeProjectSpace(value: unknown, primary: string): ProjectSpace | undefined {
  if (!value || typeof value !== 'object') return
  const { folders, home } = value as ProjectSpace
  if (!Array.isArray(folders) || !folders.length || folders.length > 32 || folders[0]?.path !== primary) return
  const ids = new Set<string>(), paths = new Set<string>()
  for (const folder of folders) {
    if (!folder || typeof folder.path !== 'string' || !folder.path || typeof folder.name !== 'string' ||
        typeof folder.id !== 'string' || !folder.id || ids.has(folder.id) || paths.has(folder.path)) return
    ids.add(folder.id)
    paths.add(folder.path)
  }
  const result: ProjectSpace = { folders: folders.map(({ id, path, name }) => ({ id, path, name })) }
  if (home && typeof home.root === 'string' && home.root && typeof home.appId === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(home.appId) && typeof home.enabled === 'boolean') {
    result.home = { root: home.root, appId: home.appId, enabled: home.enabled }
  }
  return result
}
