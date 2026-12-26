export type SourceRole = 'reader' | 'knowledge' | 'atlas' | 'site'
export declare const sourceRoles: readonly SourceRole[]
export declare const extraDatabases: readonly string[]
export declare const readerDatabases: readonly string[]
export type ExtraSourceMarker = (root: string, relativePath: string) => boolean
export declare function sourceTypes(root: string, marker: ExtraSourceMarker): SourceRole[]
export declare function hasExtraSource(root: string, marker: ExtraSourceMarker): boolean
