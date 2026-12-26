// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import {hasTable, sha} from './library.mjs'
const digest = value => sha(JSON.stringify(value))

// An explicit atlas binding takes precedence over a legacy embedded index.
// No sibling or parent path is ever inferred from a project directory.
function atlas(library, query) {
  const source = library.forSource?.('atlas')
  const db = source ? source.database('data/atlas.sqlite')
    : library.database('data/atlas.sqlite') || library.database('new-hci/data/atlas.sqlite')
  return hasTable(db, 'papers') ? query(db) : []
}
const fields = 'doi,title,en,venue,year,authorText'
const valid = (id) => typeof id === 'string' && id.length <= 240 && /^10\.\d{4,9}\/[^\s?#\\]+$/iu.test(id)
function paper(row) {
  if (!valid(row.doi)) return null
  const id = row.doi.toLowerCase()
  const title = row.en || row.title
  if (!title) return null
  let authors = []
  try {
    const data = JSON.parse(row.authorText)
    if (Array.isArray(data)) authors = data.filter((v) => typeof v === 'string')
  } catch {
    /* Match the paper reader's empty-author fallback. */
  }
  const day = String(row.year || 0)
  const venue = row.venue || ''
  const hash = digest(['paper', id, title, day, venue, authors])
  return {
    pin: { space: 'paper', id, kind: 'paper', day, title, hash },
    refs: [],
    passages: [],
    row: { title, authors, venue },
  }
}

export function paperRecord(library, target) {
  if (!valid(target.id) || target.version != null ||
      (target.hash != null && (typeof target.hash !== 'string' || !/^[a-f0-9]{64}$/.test(target.hash)))) {
    return { status: 'missing' }
  }
  try {
    const found = atlas(library, (db) =>
      db.prepare('SELECT ' + fields + ' FROM papers WHERE doi=? COLLATE NOCASE LIMIT 2').all(target.id),
    )
    if (found.length > 1) return { status: 'ambiguous' }
    const entry = found.length && paper(found[0])
    if (!entry) return { status: 'missing' }
    if (
      (target.hash && target.hash !== entry.pin.hash) ||
      (target.title != null && target.title !== entry.pin.title) ||
      (target.day != null && target.day !== entry.pin.day) ||
      (target.venue != null && target.venue !== entry.row.venue) ||
      (target.authors != null && JSON.stringify(target.authors) !== JSON.stringify(entry.row.authors))
    )
      return { status: 'changed' }
    return { status: 'ok', entry }
  } catch {
    return { status: 'missing' }
  }
}

export function searchPapers(library, term) {
  term = term.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'')
  return atlas(library, (db) => {
    const rows = db
      .prepare(
        'SELECT ' +
          fields +
          " FROM papers WHERE doi IS NOT NULL AND doi<>'' AND (doi=? COLLATE NOCASE OR instr(lower(coalesce(title,'') || ' ' || coalesce(en,'')),?)>0) ORDER BY doi=? COLLATE NOCASE DESC, year DESC, id LIMIT 12",
      )
      .all(term, term, term)
    const count = db.prepare('SELECT COUNT(*) n FROM papers WHERE doi=? COLLATE NOCASE')
    return rows
      .filter((r) => count.get(r.doi).n === 1)
      .map((r) => paper(r)?.pin)
      .filter(Boolean)
  })
}
