import { pages } from './collection-entries.mjs'
import type { AppCapability } from './contract'

export type CollectionLibrary = 'agent' | 'knowledge' | 'hci'

export type CollectionItem = {
  slug: string
  name: string
  library: CollectionLibrary
}

export const COLLECTION_ITEMS: readonly CollectionItem[] = pages.map(({slug,name,library}) => ({ slug,name,library }))

export function collectionAppId(slug: string): string {
  return `intelligent.${slug}`
}

export function collectionLibraries(item: Pick<CollectionItem, 'slug' | 'library'>): readonly CollectionLibrary[] {
  return item.slug === 'ontology' ? ['knowledge', 'agent'] : [item.library]
}

export function collectionPermissions(slug: string): readonly AppCapability[] {
  return slug === 'writing' ? ['reading', 'writing'] : ['reading']
}

type Project = { space?: import('./navigation').NavigationPreferences & { home?: { appId: string } } }
const readers = COLLECTION_ITEMS.filter(item => item.slug !== 'writing')
export const readerMenu = readers.map(item => ({ id: collectionAppId(item.slug), label: item.name, icon: 'book' as const }))
export function isReader(project: Project) {
  return readerMenu.some(item => item.id === project.space?.home?.appId)
}
export function inNavigation(project: Project) {
  return project.space?.showInNavigation ?? (isReader(project) || project.space?.home?.appId === collectionAppId('writing'))
}
