// Read-only projections of the IntelligentOS reader_participation / future_roadmap records.
import { iso, safeName } from '../library.mjs'
import { isPrivateRecord } from '../entry-trace.mjs'
import { existsVersion, slug, words } from '../publication.mjs'

export const isSlug = value => typeof value === 'string' && slug.test(value)
export const date = value => iso(value) ? value : ''
export const unique = rows => [...new Set(rows.filter(Boolean))]
export const byVersion = n => String(n).padStart(8, '0') + '.json'
export const clean = (s, n = 1200) => {
  const t = words(s, n)
  return !t || isPrivateRecord({ text: t }) ||
    /(?:^|[\s"'（(])(?:file:|\/(?:Users|private|home|tmp|var|etc|opt)\/|[A-Z]:\\)|<!--\s*personal:|\b(?:api[_-]?key|access[_-]?token|password|bearer|secret)\s*[:= ]\s*\S+/i.test(t) ? '' : t
}
export const plain = x => x && typeof x === 'object' && !Array.isArray(x) && !isPrivateRecord(x)
export const named = (label, dict = {}) => typeof label === 'string' && Object.hasOwn(dict, label) ? dict[label] : clean(label, 56)
export function versions(library, dir) {
  return library.entries(dir).filter(x => x.isFile() && /^\d{8}\.json$/.test(x.name))
    .map(x => Number(x.name.slice(0,8))).filter(existsVersion).sort((a,b) => b-a)
}

// Leave headroom for the other queries sharing this Library snapshot. Make truncation visible.
export function readScope(library, missing) {
  const partial = () => missing.add('本页关联记录较多，仅显示已核对的部分')
  function take(rows, max) {
    if (rows.length > max) partial()
    return rows.slice(0,max)
  }
  function read(path) {
    if (library.records?.size > 860 || library.recordBytes > 48 * 1024 * 1024) {
      partial()
      return null
    }
    return library.json(path)
  }
  function files(dir, pattern, max, folders = false) {
    return take(library.entries(dir).filter(x => folders ? x.isDirectory() : x.isFile())
      .map(x => x.name).filter(x => safeName(x) && pattern.test(x)).sort().reverse(), max)
  }
  return { library, take, read, files, missing }
}

