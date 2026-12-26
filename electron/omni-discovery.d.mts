import type { OmniDirectoryResult } from '../src/desktop-types'

export function createCatalogReader(root: string): (file: string) => Promise<string>
export function createOmniDiscovery(root: string): {
  verify(): Promise<{ revision: string; declarations: number; details: number }>
  resolve(utterance: string, verbatim: boolean): Promise<OmniDirectoryResult>
}
