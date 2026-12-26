export const pages: readonly {
  slug: string
  name: string
  library: 'agent' | 'knowledge' | 'hci'
  initialUrl?: string
}[]
export function nativeEntry(slug: string): string
export function nativeFiles(slug: string): { 'agentos.json': string; 'client/App.tsx': string }
