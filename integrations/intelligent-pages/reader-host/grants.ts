import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { sourceRoles, sourceTypes, type SourceRole } from '../reader-service/extra-sources.mjs'

export type Folder = { id: string; name: string; path: string; primary: boolean }
type Grant = { id: string; path: string; identity: string }
export type Target = Grant & { agent?: Grant; sources?: Partial<Record<SourceRole, Grant | null>> }
export type Slot = SourceRole | 'main' | 'agent'

export function slots(target: Target) {
  const roots = new Map<Slot, Grant>([['main', target]])
  if (target.agent) roots.set('agent', target.agent)
  for (const role of sourceRoles) {
    const grant = target.sources?.[role]
    if (grant) roots.set(role, grant)
  }
  return roots
}

export function directoryIdentity(dir: string) {
  try {
    if (!isAbsolute(dir) || resolve(dir) !== dir || dir.includes('*')) return
    const info = lstatSync(dir, { bigint: true })
    if (info.isDirectory() && realpathSync.native(dir) === dir) return info.dev + ':' + info.ino
  } catch { /* an unavailable volume is a normal folder state */ }
}

export function inside(root: string, file: string) {
  const diff = relative(root, file)
  return diff !== '..' && !diff.startsWith('..' + sep) && !isAbsolute(diff)
}

// Probe fixed markers only. Never resolve a subtree to its parent, follow
// aliases, or treat two independent hard links as proof of a source.
export function marker(root: string, path: string, directory = false) {
  let file = root
  try {
    for (const part of path.split('/')) {
      file = join(file, part)
      if (lstatSync(file).isSymbolicLink()) return false
    }
    const info = lstatSync(file)
    return directory ? info.isDirectory() : info.isFile() && info.nlink === 1
  } catch { return false }
}

function describe({ id, name, primary, path }: Folder, online: boolean) {
  const reportsOnly = basename(path) === 'daily-reports'
  const runsOnly = basename(path) === 'runs'
  const roles = online && !reportsOnly && !runsOnly ? sourceTypes(path, marker) : []
  const calendar = online && !reportsOnly && marker(path, runsOnly ? 'schedule/run-stats.sqlite' : 'runs/schedule/run-stats.sqlite')
  const reports = online && !runsOnly && (reportsOnly || marker(path, 'daily-reports', true))
  return { id, name, primary, available: roles.length > 0 || calendar || reports, reader: roles.includes('reader'), calendar, reports, roles }
}

type Candidate = { grant: Grant; info: ReturnType<typeof describe> }
function overlaps(a: Grant, b: Grant) {
  return a.identity === b.identity || inside(a.path,b.path) || inside(b.path,a.path)
}

function matching(candidates: Candidate[], role: SourceRole) {
  return candidates.filter(({ info }) => info.roles.includes(role) && (role !== 'site' || !info.roles.includes('atlas')))
}

function choose(candidates: Candidate[], preferred?: SourceRole) {
  if (preferred) {
    let options = matching(candidates, preferred)
    if (preferred === 'site' && !options.length) {
      options = matching(candidates, 'atlas').filter(({ info }) => info.roles.includes('site'))
    }
    // An explicit picker choice can resolve ambiguity. Folder order cannot.
    if (options.length) return options.length === 1 ? options[0].grant.id : ''
    const primary = candidates.filter(({ info }) => info.primary)
    return candidates.length === 1 ? candidates[0].grant.id : primary.length === 1 ? primary[0].grant.id : ''
  }
  const score = ({ info: f }: Candidate) =>
    4 * (Number(f.reader) + Number(f.calendar) + Number(f.reports)) + 2 * Number(f.reader) + Number(f.primary)
  return candidates.find(({ grant }) => marker(grant.path, 'Core-Ontology/dist/ontology_unified.sqlite'))?.grant.id ??
    candidates.sort((a,b) => score(b) - score(a))[0]?.grant.id
}

function link(selected: Candidate, available: Candidate[], preferred?: SourceRole): Target {
  const { grant, info } = selected
  if (!info.roles.length) return grant
  const other = available.filter(item => !overlaps(grant, item.grant))
  if (!preferred) {
    // Existing single-folder apps keep the historical ontology-only adapter.
    if (!marker(grant.path,'Core-Ontology/dist/ontology_unified.sqlite')) return grant
    const readers = matching(other, 'reader').filter(item => marker(item.grant.path,'worldOS/library/library.sqlite'))
    return readers.length === 1 ? { ...grant, agent: readers[0].grant } : grant
  }

  const sources: NonNullable<Target['sources']> = {}
  for (const role of sourceRoles) {
    if (matching([selected],role).length) continue
    const candidates = matching(other,role)
    if (candidates.length) sources[role] = candidates.length === 1 ? candidates[0].grant : null
  }
  // Never silently enlarge a member grant by accepting its ancestor as
  // another member. A local questions DB in an atlas is handled by Library.
  const entries = Object.entries(sources) as [SourceRole,Grant | null][]
  for (const [role,member] of entries) {
    if (member && entries.some(([otherRole,other]) => role !== otherRole && other && overlaps(member,other))) {
      sources[role] = null
    }
  }
  return { ...grant, sources }
}

// Pin the identity at grant time. A different directory at the same name
// requires a fresh page binding. Revocation is checked on each operation.
export function sourceCatalog(options: { folders: Folder[]; preferredSource?: SourceRole }) {
  const grants = options.folders.map(({ id,path }) => ({ id,path,identity:directoryIdentity(path) }))
  const preferred = sourceRoles.find(role => role === options.preferredSource)
  let hadStandaloneSite = false
  function scan() {
    const available: Candidate[] = []
    const folders = options.folders.map(folder => {
      const { id,path } = folder
      const grant = grants.find(item => item.id === id && item.path === path)
      const current = grant && directoryIdentity(path)
      if (grant && !grant.identity) grant.identity = current
      const valid = !!current && grant?.identity === current && options.folders.filter(item => item.id === id).length === 1
      const info = describe(folder, valid)
      if (info.available && current) available.push({ info, grant:{ id,path,identity:current } })
      return info
    })
    if (matching(available,'site').length) hadStandaloneSite = true
    return { folders, available }
  }
  return {
    list(selected?: string) {
      const { folders, available } = scan()
      const id = selected ?? choose(available,preferred)
      return { selectedId: folders.find(f => f.id === id && f.available)?.id ?? '', folders }
    },
    target(id: string | undefined) {
      const { available } = scan()
      const main = available.find(item => item.grant.id === id)
      if (!main) return
      const target = link(main,available,preferred)
      // A removed site must not silently turn an open reference into a
      // different record from the atlas. Only a fresh binding can fall back.
      if (target.sources && hadStandaloneSite && !matching(available,'site').length) target.sources.site = null
      return target
    },
  }
}
