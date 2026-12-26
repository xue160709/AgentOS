import { existsSync } from 'node:fs'
import * as path from 'node:path'

export const PROJECT_AGENTOS_RUNTIME_DIRECTORY = '.agentos'

/** Main-owned lexical location for a project's embedded Runtime. */
export function projectRuntimeRoot(projectPath: string): string {
  const legacy=path.join(path.resolve(projectPath),PROJECT_AGENTOS_RUNTIME_DIRECTORY)
  // Preserve existing projects. A page collection by itself is not a legacy runtime.
  if (['package.json','index.html'].some(file=>existsSync(path.join(legacy,file)))) return legacy
  return path.join(legacy,'pages','web')
}

/** Reject a canonical .agentos directory that escapes through a symlink. */
export function isContainedInProject(projectRealRoot: string, canonicalRoot: string): boolean {
  const projectRoot = path.resolve(projectRealRoot)
  const runtimeRoot = path.resolve(canonicalRoot)
  return runtimeRoot === projectRoot || runtimeRoot.startsWith(`${projectRoot}${path.sep}`)
}
