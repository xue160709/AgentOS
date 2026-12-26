import type { WorkspaceProject } from '../components/types'
import type { ConfigureProject } from './contract'
import { COLLECTION_ITEMS, collectionAppId, collectionLibraries, type CollectionItem, type CollectionLibrary } from './collection'

export type RootKey = 'collection' | CollectionLibrary
export type CollectionRoots = Record<RootKey, string>
export type SkipReason = 'name' | 'path' | 'appId'

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
}

function joinCollectionPath(root: string, slug: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return root.replace(/[\\/]+$/, '') + sep + slug
}

export function matchExistingProject(
  item: CollectionItem,
  collectionRoot: string,
  projects: readonly WorkspaceProject[],
): SkipReason | null {
  const expectedAppId = collectionAppId(item.slug)
  const expectedPath = collectionRoot ? normalizePath(joinCollectionPath(collectionRoot, item.slug)) : ''
  for (const existing of projects) {
    if (existing.name.trim() === item.name) return 'name'
    if (expectedPath && (
      normalizePath(existing.path) === expectedPath ||
      existing.space?.folders.some(folder => normalizePath(folder.path) === expectedPath) ||
      (existing.space?.home?.root && normalizePath(existing.space.home.root) === expectedPath + '/.agentos')
    )) return 'path'
    if (existing.space?.home?.appId === expectedAppId) return 'appId'
  }
  return null
}

/** 预览与提交共用清单。先去重，再按注册表的目录顺序判断缺项，不探查资料内容或申请权限。 */
export function planCollectionImport(roots: CollectionRoots, projects: readonly WorkspaceProject[]) {
  return COLLECTION_ITEMS.map(item => {
    const projectPath = roots.collection ? joinCollectionPath(roots.collection, item.slug) : ''
    const skipReason = matchExistingProject(item, roots.collection, projects)
    const libraries = collectionLibraries(item)
    const required: RootKey[] = ['collection', ...libraries]
    const missing = skipReason ? [] : required.filter(key => !roots[key])
    const command: ConfigureProject | null = skipReason || missing.length ? null : {
      type: 'project.configure',
      name: item.name,
      paths: [projectPath, ...libraries.map(library => roots[library])],
      home: 'import',
      source: projectPath,
      collectionRoot: roots.collection,
    }
    return { item, projectPath, skipReason, missing, command }
  })
}
